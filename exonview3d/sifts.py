"""Fixed SIFTS UniProt-to-PDB residue alignments.

SIFTS (PDBe) provides the residue-level mapping between UniProt and PDB entries. ExonView3D
does not align these sequences itself: it takes the SIFTS mapping as given, writes it to the
data directory once, and reuses that file afterwards (the alignment is fixed). Use refresh
to download and write it again.

Sources, in order of preference (source="auto"):
    xml  SIFTS XML, https://www.ebi.ac.uk/pdbe/files/sifts/<pdb>.xml.gz
         (residue by residue, including the "not observed" annotation)
    api  PDBe REST segments (/mappings/uniprot/<pdb>) combined with the mmCIF file

Files written to <data dir>/sifts/:
    <PDB>_<ACCESSION>_<chain>_<source>.tsv   one row per UniProt position
    <PDB>_<ACCESSION>_<chain>_<source>.json  provenance (source URLs, time, checksum, counts)
"""

import gzip
import hashlib
import json
import os
import re
import uuid
import threading
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from . import __version__
from .errors import DataError, ExonViewError, InvalidInput, UpstreamError
from .uniprot_client import UniProtClient

SIFTS_XML_URLS = (
    "https://ftp.ebi.ac.uk/pub/databases/msd/sifts/xml/{pdb}.xml.gz",
    "https://ftp.ebi.ac.uk/pub/databases/msd/sifts/split_xml/{middle}/{pdb}.xml.gz",
    "https://www.ebi.ac.uk/pdbe/files/sifts/{pdb}.xml.gz",
)

COLUMNS = [
    "unp_accession", "unp_position", "unp_residue", "pdb_id", "chain_auth", "struct_asym_id",
    "label_seq_id", "auth_seq_id", "ins_code", "pdb_residue", "observed", "identical",
]

THREE_TO_ONE = {
    "ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C", "GLN": "Q", "GLU": "E",
    "GLY": "G", "HIS": "H", "ILE": "I", "LEU": "L", "LYS": "K", "MET": "M", "PHE": "F",
    "PRO": "P", "SER": "S", "THR": "T", "TRP": "W", "TYR": "Y", "VAL": "V", "SEC": "U",
    "PYL": "O", "MSE": "M", "ASX": "B", "GLX": "Z", "UNK": "X",
}


class SiftsAlignment:

    def __init__(self, rows, meta, path=None):
        self.rows = rows
        self.meta = meta
        self.path = path

    def as_dict(self, with_rows=True):
        out = {"meta": self.meta, "file": str(self.path) if self.path else None}
        if with_rows:
            out["columns"] = COLUMNS
            out["rows"] = [[r[c] for c in COLUMNS] for r in self.rows]
        return out

    def to_tsv(self):
        lines = ["\t".join(COLUMNS)]
        for r in self.rows:
            lines.append("\t".join(str(r[c]) if not isinstance(r[c], bool) else str(int(r[c])) for c in COLUMNS))
        return "\n".join(lines) + "\n"

    def positions(self, protein_length=None):
        """{unp_position: row} used by the exon classification."""

        out = {}
        for r in self.rows:
            p = r["unp_position"]
            if protein_length is None or 1 <= p <= protein_length:
                out[p] = r
        return out

    def runs(self):
        """Contiguous observed residue runs (for the 3D view)."""

        runs = []
        for r in sorted((r for r in self.rows if r["observed"]), key=lambda r: r["unp_position"]):
            last = runs[-1] if runs else None
            if (last and last["asym"] == r["struct_asym_id"]
                    and r["label_seq_id"] == last["label_end"] + 1
                    and r["unp_position"] == last["protein_end"] + 1):
                last["label_end"] = r["label_seq_id"]
                last["protein_end"] = r["unp_position"]
            else:
                runs.append({
                    "asym": r["struct_asym_id"], "auth_asym": r["chain_auth"],
                    "protein_start": r["unp_position"], "protein_end": r["unp_position"],
                    "label_start": r["label_seq_id"], "label_end": r["label_seq_id"],
                })
        return runs


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def _residue_number(text):
    match = re.match(r"^(-?\d+)([A-Za-z]?)$", str(text or "").strip())
    return (int(match.group(1)), match.group(2)) if match else (None, "")


def parse_sifts_xml(content, pdb_id, accession, chain=None):
    """Rows of the UniProt-to-PDB alignment of one accession (and chain) from a SIFTS XML file."""

    if content[:2] == b"\x1f\x8b":
        content = gzip.decompress(content)

    try:
        root = ET.fromstring(content)
    except ET.ParseError as error:
        raise DataError(f"The SIFTS XML of {pdb_id} could not be read: {error}") from error

    release = root.attrib.get("dbVersion", "")
    rows = []

    for entity in root.iter():
        if _local(entity.tag) != "entity" or entity.attrib.get("type", "protein") != "protein":
            continue
        asym = entity.attrib.get("entityId", "")

        for residue in entity.iter():
            if _local(residue.tag) != "residue" or residue.attrib.get("dbSource") != "PDBe":
                continue

            label = _residue_number(residue.attrib.get("dbResNum"))[0]
            refs = {"UniProt": [], "PDB": []}
            not_observed = False

            for child in residue:
                name = _local(child.tag)
                if name == "crossRefDb" and child.attrib.get("dbSource") in refs:
                    refs[child.attrib["dbSource"]].append(child.attrib)
                elif name == "residueDetail" and "Not_Observed" in (child.text or ""):
                    not_observed = True

            if label is None or not refs["PDB"]:
                continue

            pdb_ref = refs["PDB"][0]
            if chain and pdb_ref.get("dbChainId") != chain:
                continue

            for uni in refs["UniProt"]:
                if not UniProtClient.same_isoform(uni.get("dbAccessionId", ""), accession):
                    continue
                position = _residue_number(uni.get("dbResNum"))[0]
                if position is None:
                    continue
                auth, ins = _residue_number(pdb_ref.get("dbResNum"))
                unp_res = uni.get("dbResName", "")
                pdb_res = THREE_TO_ONE.get(str(pdb_ref.get("dbResName", "")).upper(), "X")
                rows.append({
                    "unp_accession": uni.get("dbAccessionId", accession), "unp_position": position,
                    "unp_residue": unp_res, "pdb_id": pdb_id.upper(),
                    "chain_auth": pdb_ref.get("dbChainId", ""), "struct_asym_id": asym,
                    "label_seq_id": label, "auth_seq_id": auth if auth is not None else "",
                    "ins_code": ins, "pdb_residue": pdb_res,
                    "observed": not not_observed, "identical": unp_res == pdb_res,
                })

    return rows, release


def rows_from_segments(entry, segments, accession, protein_sequence):
    """Rows built from PDBe REST segments plus the mmCIF file (used when the XML is unavailable)."""

    rows = []
    for seg in segments:
        asym, start, end, label_start = (seg.get("struct_asym_id"), seg.get("unp_start"),
                                         seg.get("unp_end"), seg.get("label_start"))
        if asym is None or start is None or end is None or label_start is None:
            continue
        for p in range(int(start), int(end) + 1):
            label = int(label_start) + (p - int(start))
            if seg.get("label_end") is not None and label > int(seg["label_end"]):
                break
            observed, letter = entry.residue(asym, label)
            auth, ins = entry.scheme.get(asym, {}).get(label, ("", ""))
            unp_res = protein_sequence[p - 1] if protein_sequence and 1 <= p <= len(protein_sequence) else ""
            rows.append({
                "unp_accession": accession, "unp_position": p, "unp_residue": unp_res,
                "pdb_id": entry.pdb_id, "chain_auth": entry.asym_auth.get(asym, seg.get("chain_id", "")),
                "struct_asym_id": asym, "label_seq_id": label, "auth_seq_id": auth, "ins_code": ins,
                "pdb_residue": letter or "X", "observed": observed,
                "identical": bool(letter) and letter == unp_res,
            })
    return rows


class SiftsStore:
    """Builds, stores and reloads the fixed alignments."""

    def __init__(self, store, http, pdbe, pdb_store, uniprot=None, refresh=False):
        self.store = store
        self.http = http              # HttpClient (accepts gzip/XML)
        self.pdbe = pdbe
        self.pdb_store = pdb_store
        self.uniprot = uniprot
        self.refresh = refresh
        self._lock = threading.Lock()
        self._memory = {}

    def _stem(self, pdb_id, accession, chain, source):
        return f"{pdb_id.upper()}_{accession}_{chain or 'all'}_{source}"

    def _directory(self):
        return self.store.subdir("sifts")

    def _load(self, stem):
        directory = self._directory()
        tsv, meta_file = directory / f"{stem}.tsv", directory / f"{stem}.json"
        if not (tsv.is_file() and meta_file.is_file()) or self.refresh:
            return None
        meta = json.loads(meta_file.read_text())
        rows = []
        with open(tsv) as handle:
            header = handle.readline().rstrip("\n").split("\t")
            for line in handle:
                v = line.rstrip("\n").split("\t")
                r = dict(zip(header, v))
                rows.append({
                    "unp_accession": r["unp_accession"], "unp_position": int(r["unp_position"]),
                    "unp_residue": r["unp_residue"], "pdb_id": r["pdb_id"], "chain_auth": r["chain_auth"],
                    "struct_asym_id": r["struct_asym_id"], "label_seq_id": int(r["label_seq_id"]),
                    "auth_seq_id": int(r["auth_seq_id"]) if r["auth_seq_id"] not in ("", "None") else "",
                    "ins_code": r["ins_code"], "pdb_residue": r["pdb_residue"],
                    "observed": r["observed"] == "1", "identical": r["identical"] == "1",
                })
        return SiftsAlignment(rows, meta, tsv)

    def _save(self, stem, rows, meta):
        alignment = SiftsAlignment(rows, meta)
        directory = self._directory()
        tsv = directory / f"{stem}.tsv"
        text = alignment.to_tsv()
        temp = directory / f"{stem}.tsv.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
        temp.write_text(text)
        temp.replace(tsv)
        meta = dict(meta, tsv_sha256=hashlib.sha256(text.encode()).hexdigest(),
                    rows=len(rows), observed=sum(r["observed"] for r in rows),
                    identical=sum(r["identical"] for r in rows))
        (directory / f"{stem}.json").write_text(json.dumps(meta, indent=2))
        alignment.meta = meta
        alignment.path = tsv
        return alignment

    def _meta(self, pdb_id, accession, chain, source, urls, release=""):
        return {
            "pdb_id": pdb_id.upper(), "accession": accession, "chain": chain, "source": source,
            "source_urls": urls, "sifts_release": release, "program": f"ExonView3D {__version__}",
            "built": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "note": "Taken from SIFTS as given and fixed in this file; it is not recomputed.",
        }

    def get(self, pdb_id, accession, chain=None, protein_sequence=None, source="auto"):
        """The alignment of one UniProt accession (canonical or isoform) to a PDB entry/chain."""

        pdb_id = str(pdb_id).upper()
        if source not in ("auto", "xml", "api"):
            raise InvalidInput(f"Unknown SIFTS source '{source}'.", hint="Use auto, xml or api.")

        order = ["xml", "api"] if source == "auto" else [source]
        key = (pdb_id, accession, chain, source)

        with self._lock:
            if key in self._memory and not self.refresh:
                return self._memory[key]

            empty_xml = None
            for src in order:
                loaded = self._load(self._stem(pdb_id, accession, chain, src))
                if loaded is None:
                    continue
                if src == "xml" and not loaded.rows and source == "auto":
                    empty_xml = loaded
                    continue
                self._memory[key] = loaded
                return loaded

            errors = []
            for src in order:
                try:
                    alignment = self._build(pdb_id, accession, chain, protein_sequence, src)
                except ExonViewError as error:
                    errors.append(f"{src}: {error.message}")
                    continue
                if src == "xml" and not alignment.rows and source == "auto":
                    empty_xml = alignment
                    continue
                self._memory[key] = alignment
                return alignment

            if empty_xml is not None and not errors:
                self._memory[key] = empty_xml
                return empty_xml

        raise DataError("The SIFTS alignment could not be built. " + " | ".join(errors))

    def _build(self, pdb_id, accession, chain, protein_sequence, source):

        stem = self._stem(pdb_id, accession, chain, source)

        if source == "xml":
            urls = [url.format(pdb=pdb_id.lower(), middle=pdb_id.lower()[1:3])
                    for url in SIFTS_XML_URLS]
            errors = []
            for url in urls:
                try:
                    response = self.http.get(url, allow_404=True)
                except ExonViewError as error:
                    errors.append(error.message)
                    continue
                if response is None:
                    continue
                rows, release = parse_sifts_xml(response.content, pdb_id, accession, chain)
                return self._save(stem, rows, self._meta(pdb_id, accession, chain, "xml", [url], release))
            raise UpstreamError(
                f"No SIFTS XML file could be downloaded for {pdb_id}."
                + (" " + " | ".join(errors) if errors else "")
            )

        by_accession = self.pdbe.uniprot_segments(pdb_id)
        keys = [k for k in by_accession if UniProtClient.same_isoform(k, accession)]
        segments = [s for k in keys for s in by_accession[k] if chain is None or s.get("chain_id") == chain]
        if not segments:
            return self._save(stem, [], self._meta(
                pdb_id, accession, chain, "api", [f"{self.pdbe.BASE_URL}/mappings/uniprot/{pdb_id.lower()}"]))

        if protein_sequence is None and self.uniprot is not None:
            wanted = [r for r in self.uniprot.entry_sequences(UniProtClient.base_accession(accession))
                      if UniProtClient.same_isoform(r["accession"], accession)]
            protein_sequence = wanted[0]["sequence"] if wanted else None

        entry = self.pdb_store.entry(pdb_id)
        rows = rows_from_segments(entry, segments, keys[0], protein_sequence)
        urls = [f"{self.pdbe.BASE_URL}/mappings/uniprot/{pdb_id.lower()}", f"mmCIF {pdb_id}"]
        return self._save(stem, rows, self._meta(pdb_id, accession, chain, "api", urls))
