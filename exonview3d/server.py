"""Local web server: JSON API plus the bundled Mol* viewer.

Uses only the standard library. By default it listens on the loopback
interface, so the viewer is reachable from this computer only.
"""

import json
import logging
import mimetypes
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources
from urllib.parse import parse_qs, unquote, urlparse

from . import __version__
from .errors import InvalidInput, ExonViewError

log = logging.getLogger("exonview3d.server")

ROUTE_GENE = re.compile(r"^/api/gene/([^/]+)/?$")
ROUTE_TRANSCRIPT = re.compile(r"^/api/gene/([^/]+)/transcript/([^/]+)/?$")
ROUTE_STRUCTURE = re.compile(
    r"^/api/gene/([^/]+)/transcript/([^/]+)/structure\.cif$"
)
V3 = "/api/v3"
ROUTE_V3_GENE = re.compile(r"^/api/v3/gene/?$")
ROUTE_V3_ISOFORM = re.compile(r"^/api/v3/gene/([^/]+)/isoform/([^/]+)/?$")
ROUTE_V3_STRUCTURES = re.compile(r"^/api/v3/gene/([^/]+)/isoform/([^/]+)/structures/?$")
ROUTE_V3_EVALUATE = re.compile(r"^/api/v3/gene/([^/]+)/isoform/([^/]+)/evaluate/?$")
ROUTE_V3_DOMAINS = re.compile(r"^/api/v3/gene/([^/]+)/isoform/([^/]+)/domains/?$")
ROUTE_V3_SIFTS = re.compile(r"^/api/v3/gene/([^/]+)/isoform/([^/]+)/sifts/?$")
ROUTE_V3_ALIGN = re.compile(r"^/api/v3/align/?$")
ROUTE_V3_ENACT_GENE = re.compile(r"^/api/v3/gene/([^/]+)/enact/?$")
ROUTE_V3_ENACT_ISOFORM = re.compile(r"^/api/v3/gene/([^/]+)/isoform/([^/]+)/enact/?$")
ROUTE_V3_SIFTS_PDB = re.compile(r"^/api/v3/sifts/([A-Za-z0-9]{4,12})/?$")
ROUTE_V3_FILE = re.compile(r"^/api/v3/structure/(pdb|af)/([A-Za-z0-9_\-]+)\.cif$")

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")


def _static_file(name):
    """Return the bytes of a bundled static file (nested paths allowed), or None."""

    parts = [p for p in str(name).split("/") if p]

    if not parts or any(p in (".", "..") or "\\" in p or "\x00" in p for p in parts):
        return None

    try:
        return (
            resources.files("exonview3d")
            .joinpath("web", "static", *parts)
            .read_bytes()
        )
    except (FileNotFoundError, NotADirectoryError, IsADirectoryError, OSError):
        return None


def make_handler(service, pipeline=None):

    class Handler(BaseHTTPRequestHandler):

        server_version = f"ExonView3D/{__version__}"
        protocol_version = "HTTP/1.1"

        # -- helpers ---------------------------------------------------

        def log_message(self, fmt, *args):
            log.info("%s - %s", self.address_string(), fmt % args)

        def _send(self, status, body, content_type, extra=None):

            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-cache")

            for key, value in (extra or {}).items():
                self.send_header(key, value)

            self.end_headers()

            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, payload, status=200):
            body = json.dumps(payload).encode("utf-8")
            self._send(status, body, "application/json; charset=utf-8")

        def _error(self, error):

            if isinstance(error, ExonViewError):
                self._json({"error": error.to_dict()}, error.http_status)
                return

            log.exception("Unhandled error")
            self._json(
                {
                    "error": {
                        "code": "internal_error",
                        "message": "An unexpected error occurred.",
                        "hint": "Run with --verbose for details.",
                    }
                },
                500,
            )

        # -- routing ---------------------------------------------------

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):

            parsed = urlparse(self.path)
            path = parsed.path
            self.query = {k: v[0] for k, v in parse_qs(parsed.query).items()}

            try:
                self._route(path)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as error:  # noqa: BLE001 - reported as JSON
                self._error(error)

        def _route(self, path):

            if path in ("/", "/index.html"):

                body = _static_file("index.html")

                if body is None:
                    self._json(
                        {"error": {
                            "code": "missing_assets",
                            "message": "The bundled web interface is missing.",
                            "hint": "Reinstall ExonView3D.",
                        }},
                        500,
                    )
                    return

                self._send(200, body, "text/html; charset=utf-8")
                return

            if path == "/api/health":
                self._json({"status": "ok", "version": __version__})
                return

            if pipeline is not None and path.startswith(V3 + "/"):
                self._route_v3(path)
                return

            if path.startswith("/api/") and service is None:
                self._json({"error": {"code": "not_found", "message": "Unknown API endpoint."}}, 404)
                return

            match = ROUTE_STRUCTURE.match(path) if service else None

            if match:

                gene_id, transcript_id = map(unquote, match.groups())

                file_path = service.structure_file(gene_id, transcript_id)
                body = file_path.read_bytes()

                self._send(
                    200,
                    body,
                    "chemical/x-mmcif",
                    {"Content-Disposition":
                        f'inline; filename="{file_path.name}"'},
                )
                return

            match = ROUTE_TRANSCRIPT.match(path) if service else None

            if match:

                gene_id, transcript_id = map(unquote, match.groups())

                result = service.get_transcript(gene_id, transcript_id)

                if result["structure"]["status"] == "available":
                    result = {
                        **result,
                        "structure": {
                            **result["structure"],
                            "url": (
                                f"/api/gene/{result['gene']['gene_id']}"
                                f"/transcript/{transcript_id}/structure.cif"
                            ),
                        },
                    }

                self._json(result)
                return

            match = ROUTE_GENE.match(path) if service else None

            if match:
                self._json(service.search_gene(unquote(match.group(1))))
                return

            if path.startswith("/api/"):
                self._json(
                    {"error": {"code": "not_found",
                               "message": "Unknown API endpoint."}},
                    404,
                )
                return

            body = _static_file(path.lstrip("/"))

            if body is not None:
                self._send(
                    200, body,
                    mimetypes.guess_type(path)[0] or "application/octet-stream",
                )
                return

            self._json(
                {"error": {"code": "not_found", "message": "Not found."}},
                404,
            )

        def _route_v3(self, path):

            q = self.query

            if path == V3 + "/organisms":
                from .organisms import organism_list
                self._json({"organisms": organism_list()})
                return

            if ROUTE_V3_GENE.match(path):
                from .organisms import DEFAULT_ORGANISM
                self._json(pipeline.gene_mapping(
                    q.get("q", ""), q.get("organism", DEFAULT_ORGANISM)))
                return

            match = ROUTE_V3_STRUCTURES.match(path)
            if match:
                gene_id, tid = map(unquote, match.groups())
                self._json(pipeline.structures(gene_id, tid, evaluate=q.get("evaluate"), best_only=q.get("full") != "1"))
                return

            match = ROUTE_V3_EVALUATE.match(path)
            if match:
                gene_id, tid = map(unquote, match.groups())
                self._json(pipeline.evaluate(
                    gene_id, tid, q.get("source", "pdb"), q.get("id", ""), q.get("chain") or None))
                return

            match = ROUTE_V3_DOMAINS.match(path)
            if match:
                gene_id, tid = map(unquote, match.groups())
                self._json(pipeline.domains(gene_id, tid, q.get("source", "pdb"), q.get("id") or None,
                                            q.get("chain") or None))
                return

            match = ROUTE_V3_SIFTS.match(path)
            if match:
                gene_id, tid = map(unquote, match.groups())
                self._sifts(pipeline.sifts_for_isoform(
                    gene_id, tid, q.get("id", ""), q.get("chain") or None, q.get("source", "auto"),
                    refresh=q.get("refresh") == "1"), q)
                return

            match = ROUTE_V3_SIFTS_PDB.match(path)
            if match:
                self._sifts(pipeline.sifts_alignment(
                    match.group(1), q.get("accession") or None, q.get("chain") or None,
                    q.get("source", "auto"), refresh=q.get("refresh") == "1"), q)
                return

            if path == V3 + "/info":
                self._json({"version": __version__, "data_dir": str(pipeline.data_dir)})
                return

            if ROUTE_V3_ALIGN.match(path):
                for key in ("gene_a", "tid_a", "gene_b", "tid_b"):
                    if not q.get(key):
                        raise InvalidInput(f"Missing parameter '{key}'.")
                self._json(pipeline.align_isoforms(q["gene_a"], q["tid_a"], q["gene_b"], q["tid_b"]))
                return

            match = ROUTE_V3_ENACT_ISOFORM.match(path)
            if match:
                gene_id, tid = map(unquote, match.groups())
                self._enact(pipeline.enact_full(gene_id, tid), q, f"{gene_id}_{tid}")
                return

            match = ROUTE_V3_ENACT_GENE.match(path)
            if match:
                gene_id = unquote(match.group(1))
                self._enact(pipeline.enact_full(gene_id), q, f"{gene_id}")
                return

            match = ROUTE_V3_ISOFORM.match(path)
            if match:
                gene_id, tid = map(unquote, match.groups())
                self._json(pipeline.isoform_detail(gene_id, tid))
                return

            match = ROUTE_V3_FILE.match(path)
            if match:
                source, structure_id = match.groups()
                file_path = pipeline.structure_file(source, structure_id)
                self._send(200, file_path.read_bytes(), "chemical/x-mmcif",
                           {"Content-Disposition": f'inline; filename="{file_path.name}"'})
                return

            self._json({"error": {"code": "not_found", "message": "Unknown API endpoint."}}, 404)

        def _enact(self, export, q, stem):
            """The complete ENACTdb record: JSON (default; raw=0 leaves the untouched record out) or one TSV table."""

            from .enact_export import tables

            if q.get("format") == "tsv":
                available = tables(export)
                name = q.get("table", "exons")
                if name not in available:
                    raise InvalidInput(f"Unknown table '{name}'.", hint="Tables: " + ", ".join(available))
                headers, rows = available[name]
                text = "\n".join("\t".join("" if c is None else str(c) for c in row) for row in [headers] + rows) + "\n"
                self._send(200, text.encode(), "text/tab-separated-values; charset=utf-8",
                           {"Content-Disposition": f'attachment; filename="{stem}_{name}.tsv"'})
                return

            if q.get("raw") == "0":
                export = {k: v for k, v in export.items() if k != "raw"}
            extra = {"Content-Disposition": f'attachment; filename="{stem}_enactdb_full.json"'} if q.get("download") else None
            self._send(200, json.dumps(export, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", extra)

        def _sifts(self, alignment, q):

            if q.get("format") == "tsv":
                name = f"{alignment.meta['pdb_id']}_{alignment.meta['accession']}_{alignment.meta['chain'] or 'all'}.tsv"
                self._send(200, alignment.to_tsv().encode(), "text/tab-separated-values",
                           {"Content-Disposition": f'attachment; filename="{name}"'})
            else:
                self._json(alignment.as_dict(with_rows=q.get("rows", "1") != "0"))

        def _method_not_allowed(self):
            self._json(
                {"error": {"code": "method_not_allowed",
                           "message": "Only GET is supported."}},
                405,
            )

        do_POST = do_PUT = do_DELETE = do_PATCH = _method_not_allowed

    return Handler


class ViewerServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def create_server(service, host="127.0.0.1", port=8765, pipeline=None):
    """Create (but do not start) the viewer server."""

    return ViewerServer((host, port), make_handler(service, pipeline))


def serve_in_thread(server):
    """Start a server in a daemon thread (used by tests)."""

    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    return thread
