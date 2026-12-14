"""Offline tests of the stepwise pipeline using the TP53 fixture (ENACTdb + AlphaFold)
and fabricated UniProt / PDBe / PDB responses."""

import json

import pytest

from conftest import ENACT, FakeResponse, FakeSession, UNIPROT
from exonview3d.exon_parser import parse_gene
from exonview3d.mapping import align_stats, classify_exons
from exonview3d.pipeline import MappingService

NCBI = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"
PDBE = "https://www.ebi.ac.uk/pdbe/api"
DATA = __import__("pathlib").Path(__file__).parent / "data"


def _sequences():
    gene = parse_gene(json.loads((DATA / "enact_7157.json").read_text()), strict=False)
    return {t["transcript_id"]: t["protein_sequence"] for t in gene["transcripts"]}


def _fasta(records):
    return "".join(
        f">{db}|{acc}|P53_HUMAN {name} OS=Homo sapiens OX=9606 GN=TP53 PE=1 SV=4\n{seq}\n"
        for db, acc, name, seq in records
    )


def _mmcif(entity_sequence, missing):
    atoms = "\n".join(
        f"ATOM A {i} A 1" for i in range(1, len(entity_sequence) + 1) if i not in missing
    )
    scheme = "\n".join(f"A {i} {i + 93} ? A" for i in range(1, len(entity_sequence) + 1))
    return (
        "data_FAKE\n"
        "loop_\n_entity_poly.entity_id\n_entity_poly.type\n"
        "_entity_poly.pdbx_seq_one_letter_code_can\n"
        f"1 'polypeptide(L)' {entity_sequence}\n#\n"
        "loop_\n_struct_asym.id\n_struct_asym.entity_id\nA 1\n#\n"
        "loop_\n_atom_site.group_PDB\n_atom_site.label_asym_id\n_atom_site.label_seq_id\n"
        "_atom_site.auth_asym_id\n_atom_site.pdbx_PDB_model_num\n" + atoms + "\n#\n"
        "loop_\n_pdbx_poly_seq_scheme.asym_id\n_pdbx_poly_seq_scheme.seq_id\n"
        "_pdbx_poly_seq_scheme.pdb_seq_num\n_pdbx_poly_seq_scheme.pdb_ins_code\n"
        "_pdbx_poly_seq_scheme.pdb_strand_id\n" + scheme + "\n#\n"
    )


class PipelineSession(FakeSession):

    def __init__(self):
        super().__init__()
        seq = _sequences()
        self.seq = seq
        canonical = seq["NP_000537.3"]

        substituted = seq["NP_001263624.1"]
        substituted = substituted[:50] + ("A" if substituted[50] != "A" else "G") + substituted[51:]

        isoforms = [
            ("sp", "P04637", "Cellular tumor antigen p53", canonical),
            ("sp", "P04637-2", "Isoform 2 of Cellular tumor antigen p53", seq["NP_001119586.1"]),
            ("sp", "P04637-9", "Isoform 9 of Cellular tumor antigen p53", seq["NP_001119589.1"]),
            ("sp", "P04637-5", "Isoform 5 of Cellular tumor antigen p53", substituted),
        ]
        self.uniprot_fasta = _fasta(isoforms)

        # fabricated PDB 1TUP: entity = canonical 94..312, residues 100..110 unobserved,
        # one substitution at UniProt position 175 (R175H-like) -> exon becomes partial
        segment = list(canonical[93:312])
        segment[175 - 94] = "H" if segment[175 - 94] != "H" else "A"
        self.entity = "".join(segment)
        self.cif = _mmcif(self.entity, missing=set(range(7, 18)))

    xml_enabled = False

    def domain_routes(self, url):
        j = lambda obj: FakeResponse(content=json.dumps(obj).encode())
        if url in {
            "https://ftp.ebi.ac.uk/pub/databases/msd/sifts/xml/1tup.xml.gz",
            "https://ftp.ebi.ac.uk/pub/databases/msd/sifts/split_xml/tu/1tup.xml.gz",
            "https://www.ebi.ac.uk/pdbe/files/sifts/1tup.xml.gz",
        }:
            if not self.xml_enabled:
                return FakeResponse(status_code=404)
            import gzip
            return FakeResponse(content=gzip.compress(self.sifts_xml().encode()))
        if url == f"{PDBE}/mappings/pfam/1tup":
            return j({"1tup": {"Pfam": {"PF00870": {
                "identifier": "P53", "name": "P53 DNA-binding domain",
                "mappings": [{"entity_id": 1, "chain_id": "A", "struct_asym_id": "A",
                              "start": {"author_residue_number": 97, "residue_number": 4},
                              "end": {"author_residue_number": 294, "residue_number": 201}}]}}}})
        if url == "https://ted.cathdb.info/api/v1/uniprot/summary/P04637":
            return j({"count": 1, "data": [{"ted_id": "AF-P04637-F1-model_v4_TED01", "chopping": "94-292",
                                            "cath_label": "2.60.40.720", "consensus_level": "high", "plddt": 91.2}]})
        ecod_cls = {"architecture": "beta sandwich", "x_group": "Immunoglobulin-like", "h_group": "p53-like",
                    "t_group": "p53-like", "family": "P53"}
        if url == "https://prodata.swmed.edu/ecod/api/v1/domains/pdb/1tup":
            return j({"pdb_id": "1tup", "domain_count": 2, "domains": [
                {"uid": 1, "ecod_domain_id": "e1tupA1", "type": "experimental structure", "source_id": "1tup_A",
                 "chain_id": "A", "range": "94-312", "classification": ecod_cls},
                {"uid": 9, "ecod_domain_id": "e1tupB1", "type": "experimental structure", "source_id": "1tup_B",
                 "chain_id": "B", "range": "94-312", "classification": ecod_cls}]})
        if url == "https://prodata.swmed.edu/ecod/api/v1/domains/uniprot/P04637":
            return j({"domains": [{"uid": 2, "ecod_domain_id": "AF-P04637_1", "type": "AlphaFold model",
                                   "range": "94-292", "classification": ecod_cls},
                                  {"uid": 3, "ecod_domain_id": "1tupA", "type": "experimental structure",
                                   "range": "94-312", "classification": ecod_cls}]})
        return None

    def sifts_xml(self):
        three = {"A": "ALA", "R": "ARG", "N": "ASN", "D": "ASP", "C": "CYS", "Q": "GLN", "E": "GLU", "G": "GLY",
                 "H": "HIS", "I": "ILE", "L": "LEU", "K": "LYS", "M": "MET", "F": "PHE", "P": "PRO", "S": "SER",
                 "T": "THR", "W": "TRP", "Y": "TYR", "V": "VAL"}
        canonical = self.seq["NP_000537.3"]
        residues = []
        for label, letter in enumerate(self.entity, start=1):
            unp = label + 93
            detail = ('<residueDetail dbSource="PDBe" property="Annotation">Not_Observed</residueDetail>'
                      if 7 <= label <= 17 else "")
            residues.append(
                f'<residue dbSource="PDBe" dbCoordSys="PDBe" dbResNum="{label}" dbResName="{three[letter]}">'
                f'<crossRefDb dbSource="PDB" dbCoordSys="PDBresnum" dbAccessionId="1tup" dbResNum="{unp}" '
                f'dbResName="{three[letter]}" dbChainId="A"/>'
                f'<crossRefDb dbSource="UniProt" dbCoordSys="UniProt" dbAccessionId="P04637" dbResNum="{unp}" '
                f'dbResName="{canonical[unp - 1]}"/>{detail}</residue>')
        return ('<?xml version="1.0"?><entry xmlns="http://www.ebi.ac.uk/pdbe/docs/sifts/eFamily.xsd" '
                'dbSource="PDBe" dbVersion="2.0"><entity type="protein" entityId="A">'
                '<segment segId="1tup_A_94_312" start="1" end="219"><listResidue>'
                + "".join(residues) + "</listResidue></segment></entity></entry>")

    def get(self, url, **kwargs):

        self.requested.append(url)
        params = kwargs.get("params") or {}
        early = self.domain_routes(url)
        if early is not None:
            return early
        json_response = lambda obj: FakeResponse(content=json.dumps(obj).encode())

        if url == NCBI:
            ids = ["7157"] if "TP53" in params.get("term", "") else []
            return json_response({"esearchresult": {"idlist": ids}})

        if url == f"{UNIPROT}/search":
            query = params.get("query", "")
            if query.startswith("xref:geneid-7157"):
                return json_response({"results": [
                    {"primaryAccession": "P04637", "entryType": "UniProtKB reviewed (Swiss-Prot)"}]})
            if query == "accession:P04637":
                return FakeResponse(content=self.uniprot_fasta.encode(), content_type="text/plain")
            return json_response({"results": []})

        if url == f"{UNIPROT}/P04637":
            return json_response({"uniProtKBCrossReferences": [
                {"database": "RefSeq", "id": "NP_000537.3", "isoformId": "P04637-1"},
                {"database": "RefSeq", "id": "NP_001119586.1", "isoformId": "P04637-2"},
                {"database": "RefSeq", "id": "NP_001119589.1", "isoformId": "P04637-9"},
                {"database": "PDB", "id": "1TUP"},
            ]})

        if url == f"{PDBE}/mappings/best_structures/P04637":
            return json_response({"P04637": [
                {"pdb_id": "1tup", "chain_id": "A", "entity_id": 1, "experimental_method": "X-ray diffraction",
                 "resolution": 2.2, "unp_start": 94, "unp_end": 312, "coverage": 0.56},
                {"pdb_id": "2abc", "chain_id": "B", "entity_id": 1, "experimental_method": "X-ray diffraction",
                 "resolution": 1.9, "unp_start": 94, "unp_end": 312, "coverage": 0.40},
            ]})

        if url == f"{PDBE}/mappings/uniprot/1tup":
            return json_response({"1tup": {"UniProt": {"P04637": {"mappings": [{
                "entity_id": 1, "chain_id": "A", "struct_asym_id": "A", "unp_start": 94, "unp_end": 312,
                "start": {"author_residue_number": 94, "residue_number": 1},
                "end": {"author_residue_number": 312, "residue_number": 219}}]}}}})

        if url == f"{PDBE}/mappings/uniprot/2abc":     # PDBe maps this one to another isoform
            return json_response({"2abc": {"UniProt": {"P04637-2": {"mappings": [{
                "entity_id": 1, "chain_id": "B", "struct_asym_id": "B", "unp_start": 1, "unp_end": 50,
                "start": {"author_residue_number": 1, "residue_number": 1},
                "end": {"author_residue_number": 50, "residue_number": 50}}]}}}})

        if url.startswith(f"{PDBE}/mappings/"):
            return FakeResponse(status_code=404)

        domain_routes = self.domain_routes(url)
        if domain_routes is not None:
            return domain_routes

        if url == "https://www.ebi.ac.uk/pdbe/entry-files/download/1tup.cif":
            return FakeResponse(content=self.cif.encode(), content_type="chemical/x-mmcif")

        return super().get(url, **kwargs)


@pytest.fixture
def session():
    return PipelineSession()


@pytest.fixture
def pipeline(tmp_path, session):
    return MappingService(cache_dir=tmp_path / "cache", session=session)


def isoform(mapping, tid):
    return next(r for r in mapping["isoforms"] if r["transcript_id"] == tid)


def test_symbol_resolves_to_gene_id(pipeline):
    assert pipeline.resolve("TP53")["gene_id"] == "7157"
    assert pipeline.resolve("7157")["gene_id"] == "7157"


def test_alignment_requires_identical_sequences_for_100_percent():
    full = "ACDEFGHIKLMNPQRSTVWY" * 5
    assert align_stats(full, full)["coverage"] == 100.0
    shortened = full[:40] + full[60:]
    stats = align_stats(shortened, full)
    assert stats["identity"] == 100.0 and stats["coverage"] < 100.0     # not a perfect match


def test_step1_uniprot_isoform_mapping(pipeline):
    m = pipeline.gene_mapping("TP53")
    assert m["gene"]["symbol"] == "TP53" and len(m["isoforms"]) == 15

    canonical = isoform(m, "NP_000537.3")["step1"]
    assert canonical["status"] == "pass"
    assert canonical["best"]["accession"] == "P04637"          # as UniProt gives it
    assert canonical["declared"]["uniprot_isoform"] == "P04637-1"
    assert canonical["declared_matches"] is True

    assert isoform(m, "NP_001119586.1")["step1"]["best"]["accession"] == "P04637-2"
    assert isoform(m, "NP_001119589.1")["step1"]["best"]["accession"] == "P04637-9"

    substituted = isoform(m, "NP_001263624.1")["step1"]                  # one residue differs
    assert substituted["status"] == "fail"
    assert substituted["best"]["accession"] == "P04637-5"
    assert substituted["best"]["identity"] < 100.0 and substituted["best"]["coverage"] == 100.0

    absent = isoform(m, "NP_001263626.1")["step1"]                         # not in UniProt
    assert absent["status"] == "fail" and absent["best"]["coverage"] < 100.0


def test_step2_and_step3_statuses(pipeline):
    m = pipeline.gene_mapping("TP53")

    canonical = isoform(m, "NP_000537.3")
    assert canonical["step2"]["status"] == "available" and canonical["step2"]["count"] == 2
    assert canonical["step3"]["status"] == "skipped"          # PDB available: AlphaFold not needed

    failed = isoform(m, "NP_001263624.1")
    assert failed["step2"]["status"] == "skipped"              # step 1 failed -> no PDBe lookup
    assert failed["step3"]["status"] in ("available", "mismatch", "none")

    iso2 = isoform(m, "NP_001119586.1")                       # passes step 1, PDBe has no entry for P04637-2
    assert iso2["step2"]["status"] == "available" and iso2["step2"]["queried"] == "P04637"


def test_structure_evaluation_complete_partial_missing(pipeline):
    m = pipeline.gene_mapping("TP53")
    gene_id = m["gene"]["gene_id"]
    result = pipeline.structures(gene_id, "NP_000537.3")

    assert result["selected"] == {"source": "pdb", "id": "1TUP", "chain": "A"}
    rows = {r["pdb_id"]: r for r in result["pdb"]}
    assert rows["1TUP"]["status"] == "ok"
    assert rows["2ABC"]["status"] == "accession_mismatch"     # PDBe maps it to P04637-2, not P04637

    ev = pipeline.evaluate(gene_id, "NP_000537.3", "pdb", "1TUP", "A")
    assert ev["status"] == "ok" and ev["pdbe_accession"] == "P04637"
    by = {e["exon_id"]: e for e in ev["exons"]}
    statuses = {e["status"] for e in ev["exons"]}
    assert "missing" in statuses                               # residues 1-93 are absent from 1TUP
    assert "partial" in statuses                               # unobserved stretch / substitution
    assert ev["counts"]["missing"] >= 1
    for e in ev["exons"]:
        expected = {"complete": 1.0, "partial": 0.6, "missing": 0.1}[e["status"]]
        assert e["opacity"] == expected
        assert (e["status"] == "missing") == (e["observed_residues"] == 0)

    # segments use label_asym_id / label_seq_id of the entity numbering (1..219)
    seg = next(s for e in ev["exons"] for s in e["segments"])
    assert seg["label_asym_id"] == "A" and 1 <= seg["start"] <= 219


def test_isoform_detail_has_all_enact_fields(pipeline):
    m = pipeline.gene_mapping("TP53")
    d = pipeline.isoform_detail(m["gene"]["gene_id"], "NP_000537.3")
    assert d["transcript"]["protein_length"] == 393 and len(d["exons"]) == 10
    e = d["exons"][0]
    for key in ("euid", "colour", "genomic", "weighted_inclusion_frequency", "domain_sequence",
                "disorder_percent", "sequence"):
        assert key in e
    assert e["euid"]["kind"] == "exon" and e["euid"]["ordinal"] == 2   # exon 1 of TP53 is UTR
    assert len({x["colour"] for x in d["exons"]}) == 10        # every exon its own colour


def test_alphafold_fallback_is_exact_only(pipeline):
    m = pipeline.gene_mapping("TP53")
    for r in m["isoforms"]:
        s3 = r["step3"]
        if s3["status"] == "available":
            assert s3["best"]["identity"] == 100.0 and s3["best"]["coverage"] == 100.0


def test_terminal_report(pipeline):
    from exonview3d.report import format_exons, format_gene_mapping, format_structures
    m = pipeline.gene_mapping("TP53")
    text = format_gene_mapping(m)
    assert "STEP 1" in text and "STEP 2" in text and "STEP 3" in text and "P04637-9" in text
    gid = m["gene"]["gene_id"]
    s = pipeline.structures(gid, "NP_000537.3")
    ev = pipeline.evaluate(gid, "NP_000537.3", "pdb", "1TUP", "A")
    assert "1TUP:A" in format_structures(s)
    assert "COMPLETE" in format_exons(pipeline.isoform_detail(gid, "NP_000537.3"), ev) or "PARTIAL" in format_exons(
        pipeline.isoform_detail(gid, "NP_000537.3"), ev)
