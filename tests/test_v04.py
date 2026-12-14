"""Version 0.4: data directory, fixed SIFTS alignment, domains and exon relations, CLI help."""

import json
import subprocess
import sys

import pytest

from conftest import FakeResponse
from test_pipeline import PipelineSession
from exonview3d.pipeline import MappingService
from exonview3d.sifts import parse_sifts_xml

CANON = "NP_000537.3"


@pytest.fixture
def session():
    return PipelineSession()


@pytest.fixture
def pipeline(tmp_path, session):
    return MappingService(data_dir=tmp_path / "exonview3d_data", session=session)


def prepared(pipeline):
    m = pipeline.gene_mapping("TP53")
    gid = m["gene"]["gene_id"]
    pipeline.structures(gid, CANON)
    return gid


# ---- data directory -----------------------------------------------------------

def test_everything_downloaded_is_kept_in_the_data_directory(pipeline, tmp_path):
    gid = prepared(pipeline)
    pipeline.domains(gid, CANON, "pdb", "1TUP", "A")
    root = tmp_path / "exonview3d_data"

    assert (root / "README.txt").is_file() and (root / "manifest.jsonl").is_file()
    services = {p.name for p in (root / "api").iterdir()}
    assert {"ENACTdb", "UniProt", "PDBe", "NCBI_Gene", "TED", "ECOD"} <= services
    assert (root / "structures" / "pdb" / "1TUP.cif").is_file()
    assert list((root / "sifts").glob("1TUP_*.tsv")) and list((root / "sifts").glob("1TUP_*.json"))

    first = json.loads((root / "manifest.jsonl").read_text().splitlines()[0])
    assert {"time", "service", "url", "status", "bytes", "sha256", "file"} <= first.keys()


def test_second_run_works_offline_from_the_data_directory(pipeline, tmp_path):
    gid = prepared(pipeline)
    first = pipeline.domains(gid, CANON, "pdb", "1TUP", "A")

    class NoNetwork:
        headers = {}
        def get(self, *a, **k):
            raise AssertionError(f"network used: {a}")

    offline = MappingService(data_dir=tmp_path / "exonview3d_data", session=NoNetwork(), offline=True)
    m = offline.gene_mapping("TP53")
    offline.structures(m["gene"]["gene_id"], CANON)
    again = offline.domains(m["gene"]["gene_id"], CANON, "pdb", "1TUP", "A")
    assert [d["id"] for d in again["domains"]] == [d["id"] for d in first["domains"]]


def test_offline_without_saved_data_is_a_clear_error(tmp_path):
    from exonview3d.errors import UpstreamError
    offline = MappingService(data_dir=tmp_path / "d", session=PipelineSession(), offline=True)
    with pytest.raises(UpstreamError, match="offline"):
        offline.gene_mapping("TP53")


def test_default_data_directory_is_in_the_current_folder(tmp_path, monkeypatch):
    from exonview3d.config import default_data_dir
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("EXONVIEW3D_DATA_DIR", raising=False)
    monkeypatch.delenv("EXONVIEW3D_CACHE_DIR", raising=False)
    assert default_data_dir() == tmp_path / "exonview3d_data"


# ---- SIFTS ----------------------------------------------------------------------

def test_sifts_xml_and_api_give_the_same_alignment(tmp_path, session):
    session.xml_enabled = True
    xml_service = MappingService(data_dir=tmp_path / "x", session=session)
    xml = xml_service.sifts_alignment("1TUP", "P04637", "A")
    assert xml.meta["source"] == "xml"

    session2 = PipelineSession()
    api_service = MappingService(data_dir=tmp_path / "a", session=session2)
    api = api_service.sifts_alignment("1TUP", "P04637", "A", source="api")
    assert api.meta["source"] == "api"

    key = lambda r: (r["unp_position"], r["label_seq_id"], r["auth_seq_id"], r["observed"], r["identical"])
    assert [key(r) for r in xml.rows] == [key(r) for r in api.rows]
    assert len(xml.rows) == 219 and sum(r["observed"] for r in xml.rows) == 208
    assert xml.rows[0]["unp_position"] == 94 and xml.rows[0]["auth_seq_id"] == 94
    assert sum(not r["identical"] for r in xml.rows) == 1       # the fabricated substitution



@pytest.mark.parametrize("cached", [False, True])
def test_auto_uses_api_when_xml_has_no_requested_isoform(pipeline, monkeypatch, cached):
    from exonview3d.sifts import SiftsAlignment

    store = pipeline.sifts
    empty = SiftsAlignment([], {"source": "xml"})
    row = {
        "unp_accession": "P04637-2", "unp_position": 1, "unp_residue": "M",
        "pdb_id": "1TUP", "chain_auth": "A", "struct_asym_id": "A",
        "label_seq_id": 1, "auth_seq_id": 1, "ins_code": "",
        "pdb_residue": "M", "observed": True, "identical": True,
    }
    api = SiftsAlignment([row], {"source": "api"})

    if cached:
        monkeypatch.setattr(store, "_load", lambda stem: empty if stem.endswith("_xml") else None)
        monkeypatch.setattr(store, "_build", lambda *args: api)
    else:
        monkeypatch.setattr(store, "_load", lambda stem: None)
        monkeypatch.setattr(store, "_build", lambda *args: empty if args[-1] == "xml" else api)

    result = store.get("1TUP", "P04637-2", "A", "M" * 20)
    assert result is api
    assert result.meta["source"] == "api"

def test_sifts_alignment_is_fixed_once_saved(tmp_path, session):
    service = MappingService(data_dir=tmp_path / "d", session=session)
    first = service.sifts_alignment("1TUP", "P04637", "A", source="api")
    tsv = first.path.read_text()

    session.entity = "G" * 219            # the "remote" data changes
    session.cif = session.cif.replace("polypeptide(L)' ", "polypeptide(L)' ")
    again = MappingService(data_dir=tmp_path / "d", session=session).sifts_alignment("1TUP", "P04637", "A", source="api")
    assert again.path.read_text() == tsv                      # reused unchanged

    meta = json.loads(first.path.with_suffix(".json").read_text())
    assert meta["source"] == "api" and meta["tsv_sha256"] and "not recomputed" in meta["note"]


def test_sifts_without_accession_needs_a_choice_only_when_ambiguous(pipeline):
    alignment = pipeline.sifts_alignment("1TUP", None, "A", source="api")      # single accession on chain A
    assert alignment.meta["accession"] == "P04637"


def test_parse_sifts_xml_filters_accession_and_chain(session):
    xml = session.sifts_xml().encode()
    rows, release = parse_sifts_xml(xml, "1tup", "P04637", "A")
    assert len(rows) == 219 and release == "2.0"
    assert parse_sifts_xml(xml, "1tup", "P04637-2", "A")[0] == []              # other isoform: no mapping
    assert parse_sifts_xml(xml, "1tup", "P04637", "B")[0] == []                # other chain


def test_exon_status_comes_from_the_fixed_alignment(pipeline):
    gid = prepared(pipeline)
    ev = pipeline.evaluate(gid, CANON, "pdb", "1TUP", "A")
    assert ev["status"] == "ok" and ev["alignment"]["source"] == "api" and ev["alignment"]["file"].endswith(".tsv")
    assert ev["runs"][0]["protein_start"] == 94 and ev["runs"][-1]["protein_end"] == 312
    assert sum(r["protein_end"] - r["protein_start"] + 1 for r in ev["runs"]) == ev["observed_residues"]


# ---- domains ----------------------------------------------------------------------

def test_three_tracks_and_exon_participation(pipeline):
    gid = prepared(pipeline)
    d = pipeline.domains(gid, CANON, "pdb", "1TUP", "A")

    assert [t for t in d["tracks"]] == ["ECOD", "TED", "Pfam"]
    assert all(t["status"] == "ok" for t in d["tracks"].values())

    ted = d["tracks"]["TED"]["domains"][0]
    assert ted["segments"] == [[94, 292]] and "TED" in ted["label"]
    ecod = d["tracks"]["ECOD"]["domains"]
    assert len(ecod) == 1 and ecod[0]["segments"] == [[94, 312]]              # chain B domain excluded
    assert ecod[0]["observed_residues"] == 208 and ecod[0]["observed_percent"] == pytest.approx(95.0, abs=0.1)
    pfam = {x["label"]: x for x in d["tracks"]["Pfam"]["domains"]}
    assert pfam["P53"]["segments"] == [[99, 289]]                          # from the ENACTdb record
    assert set(pfam) == {"TAD2", "P53", "P53_tetramer", "P53_TAD"}
    assert "ENACTdb" in d["tracks"]["Pfam"]["origin"]

    rel = next(r for r in d["domains"] if r["source"] == "TED")
    assert rel["relation"] == "spans 5 exons"
    by = {e["exon_id"].split(".")[3]: e for e in rel["exons"]}
    assert set(by) == {"4", "5", "6", "7", "8"}
    assert by["4"]["overlap"] == 32 and not by["4"]["whole_exon"]             # exon 4 = 33-125, domain starts at 94
    assert by["5"]["whole_exon"] and by["6"]["whole_exon"] and by["7"]["whole_exon"]
    assert by["8"]["overlap"] == 31 and not by["8"]["whole_exon"]

    per_exon = d["per_exon"]
    exon5 = next(k for k in per_exon if k.split(".")[3] == "5")
    assert {x["source"] for x in per_exon[exon5]} == {"ECOD", "TED", "Pfam"}


def test_domain_inside_a_single_exon():
    from exonview3d.domains import exon_domain_relations
    exons = [{"exon_id": "T.1.G.2.0.0", "start": 1, "end": 50}, {"exon_id": "T.1.G.3.0.0", "start": 51, "end": 100}]
    tracks = {"TED": {"domains": [
        {"source": "TED", "id": "a", "label": "a", "colour": "#000", "segments": [[10, 30]], "length": 21},
        {"source": "TED", "id": "b", "label": "b", "colour": "#000", "segments": [[1, 50]], "length": 50},
        {"source": "TED", "id": "c", "label": "c", "colour": "#000", "segments": [[40, 60], [80, 90]], "length": 32}]}}
    rel = {r["id"]: r for r in exon_domain_relations(tracks, exons)["domains"]}
    assert rel["a"]["relation"] == "within one exon" and not rel["a"]["exons"][0]["whole_exon"]
    assert rel["b"]["relation"] == "within one exon" and rel["b"]["exons"][0]["whole_exon"]
    assert rel["c"]["relation"] == "spans 2 exons"


def test_without_a_structure_ecod_uses_alphafold_domains_and_pfam_comes_from_enact(pipeline):
    gid = prepared(pipeline)
    d = pipeline.domains(gid, CANON, "none", None, None)
    assert d["tracks"]["ECOD"]["domains"][0]["segments"] == [[94, 292]]       # AlphaFold-based only
    assert set(d["tracks"]) == {"ECOD", "TED", "Pfam"}
    assert d["tracks"]["TED"]["status"] == "ok"
    assert "ENACTdb" in d["tracks"]["Pfam"]["origin"]


def test_domain_projection_onto_a_shorter_isoform():
    from exonview3d.domains import canonical_to_isoform
    canonical = "ACDEFGHIKLMNPQRSTVWY" * 3
    isoform = canonical[:20] + canonical[35:]                                  # residues 21-35 skipped
    mapping = canonical_to_isoform(isoform, canonical)
    assert mapping[20] == 20 and mapping[36] == 21 and 25 not in mapping


def test_a_failing_domain_service_does_not_break_the_other_tracks(pipeline, session):
    gid = prepared(pipeline)
    original = session.domain_routes
    session.domain_routes = lambda url: FakeResponse(status_code=500) if "ted.cathdb" in url else original(url)
    d = pipeline.domains(gid, CANON, "pdb", "1TUP", "A")
    assert d["tracks"]["TED"]["status"] == "error" and d["tracks"]["ECOD"]["status"] == "ok"


def test_isoform_without_a_perfect_uniprot_match_still_gets_projected_domains(pipeline):
    gid = prepared(pipeline)
    d = pipeline.domains(gid, "NP_001263624.1", "none", None, None)       # one residue differs from P04637-5
    assert d["approximate"] and "P04637-5" in d["approximate"]
    ted = d["tracks"]["TED"]
    assert ted["status"] == "ok" and ted["approximate"] is True and "approximate" in ted["origin"]
    assert ted["domains"][0]["segments"]                                      # projected through the alignment
    assert d["tracks"]["Pfam"]["domains"]                                     # ENACTdb, isoform numbering
    json.dumps(d)                                                             # the server sends this as JSON


# ---- server -------------------------------------------------------------------------

def test_server_domain_and_sifts_endpoints(tmp_path, session):
    import threading, urllib.request
    from exonview3d.server import create_server
    pipeline = MappingService(data_dir=tmp_path / "d", session=session)
    server = create_server(None, "127.0.0.1", 0, pipeline=pipeline)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        get = lambda path: urllib.request.urlopen(base + path).read()
        get("/api/v3/gene?q=TP53")
        d = json.loads(get(f"/api/v3/gene/7157/isoform/{CANON}/domains?source=pdb&id=1TUP&chain=A"))
        assert d["tracks"]["TED"]["domains"]
        s = json.loads(get(f"/api/v3/gene/7157/isoform/{CANON}/sifts?id=1TUP&chain=A"))
        assert s["meta"]["rows"] == 219 and s["columns"][0] == "unp_accession"
        tsv = get(f"/api/v3/gene/7157/isoform/{CANON}/sifts?id=1TUP&chain=A&format=tsv").decode()
        assert tsv.startswith("unp_accession\t") and len(tsv.splitlines()) == 220
        info = json.loads(get("/api/v3/info"))
        assert info["version"] == "0.4.0" and info["data_dir"].endswith("d")
    finally:
        server.shutdown(); server.server_close()


# ---- CLI --------------------------------------------------------------------------------

def run_cli(*args):
    return subprocess.run([sys.executable, "-m", "exonview3d", *args], capture_output=True, text=True)


@pytest.mark.parametrize("command", ["serve", "map", "domains", "sifts", "gene", "data", "check"])
def test_every_command_has_documented_flags(command):
    out = run_cli(command, "--help").stdout
    assert "--data-dir" in out and "--refresh" in out and "--offline" in out and "--ca-bundle" in out
    assert len(out.splitlines()) > 20


def test_isoform_flag_is_visible_in_map_and_domains_and_serve():
    for command in ("map", "domains", "serve", "gene"):
        out = run_cli(command, "--help").stdout
        assert "--isoform" in out.split("positional arguments")[0] or "--isoform" in out
    usage = run_cli("map", "--help").stdout.split("\n\n")[0]
    assert "--isoform" in usage                       # long name shown in the usage line, not only -t


def test_short_flag_and_aliases_still_work():
    from exonview3d.cli import build_parser
    p = build_parser()
    assert p.parse_args(["map", "TP53", "-t", "NP_1"]).isoform == "NP_1"
    assert p.parse_args(["map", "TP53", "--transcript", "NP_1"]).isoform == "NP_1"
    assert p.parse_args(["gene", "7157", "--isoform", "NP_1"]).transcript == "NP_1"
    assert p.parse_args(["map", "TP53", "--cache-dir", "x"]).data_dir == "x"


def test_banner_is_printed_in_terminals_only():
    from exonview3d import banner
    assert "ExonView3D" in banner.render(False) and "0.4.0" in banner.render(False)
    colored = banner.render(True)
    assert "\x1b[" in colored and "\u2580" in colored and len(colored.splitlines()) > 12
    assert "\x1b[" not in run_cli("--version").stdout                          # piped: no escape codes


def test_logo_and_page_are_served(tmp_path, session):
    import threading, urllib.request
    from exonview3d.server import create_server
    server = create_server(None, "127.0.0.1", 0,
                           pipeline=MappingService(data_dir=tmp_path / "d", session=session))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        page = urllib.request.urlopen(base + "/").read()
        assert b"ExonView3D" in page and b"icon.png" in page
        for name in ("logo.png", "icon.png"):
            data = urllib.request.urlopen(base + "/" + name).read()
            assert data[:8] == b"\x89PNG\r\n\x1a\n"
        js = urllib.request.urlopen(base + "/molstar.js").read()
        assert b"extension-exonview3d" in js and b"/api/v3/gene/" in js          # the panel is in the bundle
    finally:
        server.shutdown(); server.server_close()


def test_domain_labels_from_nested_api_payload_are_display_strings():
    from exonview3d.domains import _record
    from exonview3d.report import format_domains

    domain = _record("ECOD", 0, "e1", {"name": "TP53 DNA-binding", "id": "1.1.1"},
                     {10, 11}, None)
    result = {
        "transcript_id": CANON,
        "structure": {"source": "pdb", "id": "9R2Q", "chain": "K"},
        "tracks": {},
        "domains": [{**domain, "relation": "within one exon", "exons": []}],
    }

    assert domain["label"] == "TP53 DNA-binding"
    assert "TP53 DNA-binding" in format_domains(result)
