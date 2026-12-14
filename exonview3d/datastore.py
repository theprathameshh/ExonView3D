"""The data directory: everything ExonView3D downloads is kept here.

Default location: ./exonview3d_data in the folder the program is started from
(override with --data-dir or EXONVIEW3D_DATA_DIR).

    exonview3d_data/
        manifest.jsonl          one line per download (time, URL, size, sha256, file)
        api/<service>/...       raw responses of ENACTdb, NCBI, UniProt, PDBe, TED, ECOD, AlphaFold DB
        structures/pdb/         PDB mmCIF files
        structures/alphafold/   AlphaFold DB models
        sifts/                  fixed SIFTS UniProt-to-PDB residue alignments (TSV + provenance JSON)

Responses are kept and reused, so a search gives the same result later and works offline.
--refresh downloads again; --offline never touches the network.
"""

import hashlib
import json
import os
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

README = """ExonView3D data directory

Everything ExonView3D downloads is stored here and reused on later runs.
  manifest.jsonl         log of every download (time, URL, bytes, sha256, file)
  api/<service>/         raw API responses (JSON/XML/text)
  structures/pdb/        PDB mmCIF files
  structures/alphafold/  AlphaFold DB models
  sifts/                 SIFTS UniProt-to-PDB residue alignments, fixed once saved

Run with --refresh to download again, --offline to use only these files.
It is safe to delete this folder; it is recreated and refilled on demand.
"""


def _slug(text, limit=60):
    return re.sub(r"[^A-Za-z0-9._-]+", "_", text).strip("_")[:limit] or "x"


class DataStore:

    def __init__(self, root, refresh=False, offline=False):

        self.root = Path(root).expanduser().resolve()
        self.refresh = bool(refresh)
        self.offline = bool(offline)
        self._lock = threading.Lock()
        self._ready = False

    # -- layout ---------------------------------------------------------

    def prepare(self):
        if self._ready:
            return
        with self._lock:
            if self._ready:
                return
            self.root.mkdir(parents=True, exist_ok=True)
            readme = self.root / "README.txt"
            if not readme.exists():
                readme.write_text(README)
            self._ready = True

    def subdir(self, *parts):
        path = self.root.joinpath(*parts)
        path.mkdir(parents=True, exist_ok=True)
        return path

    # -- API responses ---------------------------------------------------

    @staticmethod
    def _key(url, params):
        items = sorted((str(k), str(v)) for k, v in (params or {}).items())
        return hashlib.sha256((url + "|" + repr(items)).encode()).hexdigest()

    def _stem(self, service, url, params):
        digest = self._key(url, params)
        tail = _slug(url.split("://", 1)[-1].split("/", 1)[-1])
        return self.root / "api" / _slug(service, 30) / f"{tail}__{digest[:10]}"

    def _path(self, service, url, params, ext):
        stem = self._stem(service, url, params)
        return stem.with_name(f"{stem.name}.{ext}")

    @staticmethod
    def _ext(content_type, content):
        ct = (content_type or "").lower()
        if "json" in ct or content[:1] in (b"{", b"["):
            return "json"
        if "xml" in ct or content[:5] == b"<?xml":
            return "xml"
        return "txt"

    def lookup(self, service, url, params=None):
        """Cached response as (status_code, bytes), or None."""

        if self.refresh:
            return None

        for ext in ("json", "xml", "txt"):
            candidate = self._path(service, url, params, ext)
            if candidate.is_file():
                return 200, candidate.read_bytes()
        if self._path(service, url, params, "404").is_file():
            return 404, b""
        return None

    def save(self, service, url, params, status, content, content_type=""):

        if status not in (200, 404):
            return None

        self.prepare()

        if status == 404:
            path = self._path(service, url, params, "404")
            content = b""
        else:
            path = self._path(service, url, params, self._ext(content_type, content))

        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(path.name + f".{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
        temporary.write_bytes(content)
        temporary.replace(path)

        self.log(service, url, params, status, content, path)

        return path

    # -- manifest --------------------------------------------------------

    def log(self, service, url, params, status, content, path):

        self.prepare()

        record = {
            "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "service": service, "url": url, "params": params or {},
            "status": status, "bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest() if content else "",
            "file": str(Path(path).relative_to(self.root)),
        }

        with self._lock:
            with open(self.root / "manifest.jsonl", "a") as handle:
                handle.write(json.dumps(record) + "\n")
