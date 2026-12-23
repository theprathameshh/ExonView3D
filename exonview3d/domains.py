"""Domain annotation of an isoform: ECOD, TED and Pfam, and how exons take part in them.

Tracks (all expressed in the residue numbering of the RefSeq isoform, which equals the UniProt
isoform numbering once step 1 has passed):

    ECOD  experimental structure: ECOD API /domains/pdb/<id> (author numbering of the PDB entry,
          carried to UniProt positions through the fixed SIFTS alignment);
          no PDB structure: AlphaFold-based ECOD domains from /domains/uniprot/<acc>
    TED   The Encyclopedia of Domains (AlphaFold DB v4 models, canonical UniProt numbering),
          carried to the isoform by aligning the isoform to the canonical sequence
    Pfam  the Pfam annotation that ENACTdb provides for the isoform (no structure needed)

When an isoform is not identical to a UniProt isoform (step 1 failed), TED and the AlphaFold-based
ECOD domains are still shown, projected onto the isoform through its alignment to the canonical UniProt
sequence; those tracks are marked "approximate".
"""

import re

from Bio.Align import PairwiseAligner

from .errors import ExonViewError
from .euid import PREVALENCE, decode_euid
from .uniprot_client import UniProtClient

ECOD_API = ["https://prodata.swmed.edu/ecod/api/v1", "http://prodata.swmed.edu/ecod/api/v1"]
TED_API = "https://ted.cathdb.info/api/v1/uniprot/summary/{acc}"

TRACKS = ["ECOD", "TED", "Pfam"]
HUE_OFFSET = {"ECOD": 10, "TED": 130, "Pfam": 250}


# ----------------------------------------------------------------------
# Colours: any number of domains, each its own hue
# ----------------------------------------------------------------------

def _hsl(h, s, l):
    s, l = s / 100.0, l / 100.0
    k = lambda n: (n + h / 30.0) % 12
    a = s * min(l, 1 - l)
    f = lambda n: l - a * max(-1, min(k(n) - 3, min(9 - k(n), 1)))
    return "#%02x%02x%02x" % tuple(round(255 * f(n)) for n in (0, 8, 4))


def domain_colour(source, index):
    hue = (HUE_OFFSET.get(source, 0) + index * 137.508) % 360
    return _hsl(hue, 62, 52 if index % 2 == 0 else 62)


# ----------------------------------------------------------------------
# Range parsing and compression
# ----------------------------------------------------------------------

def to_segments(positions):
    """Sorted unique positions -> [[start, end], ...]."""

    out = []
    for p in sorted(set(positions)):
        if out and p == out[-1][1] + 1:
            out[-1][1] = p
        else:
            out.append([p, p])
    return out


def parse_chopping(text):
    """TED chopping '17-100_150-200' -> [(17, 100), (150, 200)]."""

    out = []
    for part in re.split(r"[_,]", str(text or "")):
        m = re.match(r"^\s*(\d+)\s*-\s*(\d+)\s*$", part)
        if m:
            out.append((int(m.group(1)), int(m.group(2))))
    return out


AUTH_RANGE = re.compile(
    r"^(?:(?P<chain>[A-Za-z0-9]+):)?(?P<s>-?\d+)(?P<si>[A-Za-z]?)-(?P<e>-?\d+)(?P<ei>[A-Za-z]?)$")


def parse_author_ranges(text):
    """ECOD range 'A:1-10,A:20P-30' -> [(chain|None, (1,''), (10,'')), ...]."""

    out = []
    for part in str(text or "").replace(" ", "").split(","):
        m = AUTH_RANGE.match(part)
        if m:
            out.append((m.group("chain"), (int(m.group("s")), m.group("si")), (int(m.group("e")), m.group("ei"))))
    return out


# ----------------------------------------------------------------------
# Alignment helpers
# ----------------------------------------------------------------------

def canonical_to_isoform(isoform_sequence, canonical_sequence):
    """{canonical position: isoform position} for aligned residues (1-based)."""

    if isoform_sequence == canonical_sequence:
        return {p: p for p in range(1, len(isoform_sequence) + 1)}

    aligner = PairwiseAligner()
    aligner.mode = "global"
    aligner.match_score, aligner.mismatch_score = 2.0, -1.0
    aligner.open_gap_score, aligner.extend_gap_score = -10.0, -0.5
    alignment = aligner.align(canonical_sequence, isoform_sequence)[0]

    out = {}
    for (cs, ce), (is_, _ie) in zip(*alignment.aligned):
        for k in range(ce - cs):
            out[int(cs) + k + 1] = int(is_) + k + 1
    return out


class ChainMap:
    """Residue lookups of one chain taken from the fixed SIFTS alignment."""

    def __init__(self, rows, chain=None):
        rows = [r for r in rows if chain is None or r["chain_auth"] == chain]
        self.rows = sorted(rows, key=lambda r: (r["struct_asym_id"], r["label_seq_id"]))
        self.label_to_unp = {r["label_seq_id"]: r["unp_position"] for r in self.rows}
        self.observed = {r["unp_position"] for r in self.rows if r["observed"]}
        self.auth_index = {}
        for i, r in enumerate(self.rows):
            if r["auth_seq_id"] != "":
                self.auth_index.setdefault((r["auth_seq_id"], r["ins_code"]), i)

    def from_label(self, ranges):
        return {self.label_to_unp[l] for s, e in ranges for l in range(s, e + 1) if l in self.label_to_unp}

    def from_author(self, ranges):
        positions = set()
        for _chain, (s, si), (e, ei) in ranges:
            i = self.auth_index.get((s, si))
            j = self.auth_index.get((e, ei))
            if i is None:
                i = next((k for k, r in enumerate(self.rows) if r["auth_seq_id"] != "" and r["auth_seq_id"] >= s), None)
            if j is None:
                j = next((k for k in range(len(self.rows) - 1, -1, -1)
                          if self.rows[k]["auth_seq_id"] != "" and self.rows[k]["auth_seq_id"] <= e), None)
            if i is not None and j is not None and i <= j:
                positions.update(r["unp_position"] for r in self.rows[i:j + 1])
        return positions


# ----------------------------------------------------------------------
# Remote sources
# ----------------------------------------------------------------------

class DomainSources:
    """TED, ECOD and the PDBe SIFTS domain mappings."""

    def __init__(self, ted_http, ecod_http, pdbe):
        self.ted_http = ted_http      # HttpClient("TED") with the data store
        self.ecod_http = ecod_http    # HttpClient("ECOD") with the data store
        self.pdbe = pdbe

    # TED -----------------------------------------------------------------

    def ted(self, accession):
        """TED domains of a canonical UniProt accession (AlphaFold DB numbering)."""

        domains, skip, total = [], 0, None
        while True:
            response = self.ted_http.get(TED_API.format(acc=accession),
                                     params={"skip": skip, "limit": 100}, allow_404=True)
            if response is None:
                break
            payload = response.json()
            data = payload.get("data", []) if isinstance(payload, dict) else payload
            total = payload.get("count") if isinstance(payload, dict) else None
            domains.extend(data)
            skip += len(data)
            if not data or total is None or skip >= total:
                break
        return domains

    # ECOD ------------------------------------------------------------------

    def _ecod(self, path):
        last = None
        for base in ECOD_API:
            try:
                response = self.ecod_http.get(f"{base}/{path}", allow_404=True)
            except ExonViewError as error:
                last = error
                continue
            if response is None:
                return {}
            return response.json()
        raise last

    def ecod_pdb(self, pdb_id):
        return self._ecod(f"domains/pdb/{str(pdb_id).lower()}").get("domains", [])

    def ecod_uniprot(self, accession):
        return self._ecod(f"domains/uniprot/{accession}").get("domains", [])



# ----------------------------------------------------------------------
# Track building
# ----------------------------------------------------------------------

def _display_label(value):
    if isinstance(value, dict):
        for key in ("name", "label", "id", "code", "classification"):
            if value.get(key) not in (None, ""):
                return _display_label(value[key])
        return " ".join(filter(None, (_display_label(v) for v in value.values()))) or "Unknown domain"
    if isinstance(value, (list, tuple)):
        return " ".join(filter(None, (_display_label(v) for v in value))) or "Unknown domain"
    return str(value) if value not in (None, "") else "Unknown domain"


def _record(source, index, uid, label, positions, observed=None, **info):
    label = _display_label(label)
    segments = to_segments(positions)
    length = sum(e - s + 1 for s, e in segments)
    record = {
        "id": uid, "label": label, "source": source, "colour": domain_colour(source, index),
        "segments": segments, "length": length, "info": {k: v for k, v in info.items() if v not in (None, "")},
    }
    if observed is not None:
        n = sum(1 for p in positions if p in observed)
        record["observed_residues"] = n
        record["observed_percent"] = round(100.0 * n / length, 1) if length else 0.0
    return record


def _finish(domains, protein_length):
    kept = []
    for d in domains:
        d["segments"] = [[max(1, s), min(protein_length, e)] for s, e in d["segments"] if s <= protein_length and e >= 1]
        if d["segments"]:
            d["length"] = sum(e - s + 1 for s, e in d["segments"])
            kept.append(d)
    return kept


def _track(source, origin, domains, status=None, message=""):
    status = status or ("ok" if domains else "none")
    return {"source": source, "origin": origin, "status": status, "message": message, "domains": domains}


class DomainService:

    def __init__(self, sources):
        self.sources = sources

    def tracks(self, protein_sequence, enact_domains, canonical_sequence, accession,
               alignment=None, chain=None, pdb_id=None, structure_source=None, approximate=None):
        """The three domain tracks for an isoform; each fails independently.

        approximate: text describing an imperfect UniProt match (the tracks are then projected by alignment).
        """

        length = len(protein_sequence)
        chain_map = ChainMap(alignment.rows, chain) if alignment is not None and alignment.rows else None
        observed = chain_map.observed if chain_map else None
        out = {}

        # ECOD ----------------------------------------------------------------
        def ecod():
            if chain_map and pdb_id:
                domains = []
                for i, d in enumerate(self.sources.ecod_pdb(pdb_id)):
                    d_chain = d.get("chain_id") or str(d.get("source_id", "")).split("_")[-1]
                    if d_chain != chain:
                        continue
                    positions = chain_map.from_author(parse_author_ranges(d.get("range")))
                    cls = d.get("classification") or {}
                    domains.append(_record(
                        "ECOD", len(domains), d.get("ecod_domain_id") or str(d.get("uid")),
                        cls.get("family") or cls.get("h_group") or d.get("ecod_domain_id") or "ECOD domain",
                        positions, observed, **cls, type=d.get("type"), ecod_uid=d.get("uid")))
                return _track("ECOD", f"ECOD API, PDB {pdb_id} chain {chain} (author numbering through SIFTS)",
                              _finish([d for d in domains if d["segments"]], length))
            domains = []
            mapping = canonical_to_isoform(protein_sequence, canonical_sequence) if canonical_sequence else None
            if mapping is None:
                return _track("ECOD", "", [], "not_applicable", "No canonical UniProt sequence to project from.")
            for d in self.sources.ecod_uniprot(UniProtClient.base_accession(accession)):
                if "alphafold" not in str(d.get("type", "")).lower():
                    continue
                positions = set()
                for _c, (s, _si), (e, _ei) in parse_author_ranges(d.get("range")):
                    positions.update(mapping[p] for p in range(s, e + 1) if p in mapping)
                cls = d.get("classification") or {}
                domains.append(_record("ECOD", len(domains), d.get("ecod_domain_id") or str(d.get("uid")),
                                       cls.get("family") or cls.get("h_group") or "ECOD domain",
                                       positions, None, **cls, type=d.get("type"), ecod_uid=d.get("uid")))
            return _track("ECOD", f"ECOD API, AlphaFold-based domains of {UniProtClient.base_accession(accession)}",
                          _finish([d for d in domains if d["segments"]], length))

        # TED -------------------------------------------------------------------
        def ted():
            if not canonical_sequence:
                return _track("TED", "", [], "not_applicable", "No canonical UniProt sequence to project from.")
            base = UniProtClient.base_accession(accession)
            mapping = canonical_to_isoform(protein_sequence, canonical_sequence)
            domains = []
            for d in self.sources.ted(base):
                positions = set()
                for s, e in parse_chopping(d.get("chopping")):
                    positions.update(mapping[p] for p in range(s, e + 1) if p in mapping)
                domains.append(_record(
                    "TED", len(domains), d.get("ted_id") or f"TED{len(domains) + 1:02d}",
                    d.get("ted_id") or "TED domain", positions, observed,
                    consensus=d.get("consensus_level"), plddt=d.get("plddt")))
            return _track("TED", f"TED (AlphaFold DB models of {base}), projected onto this isoform",
                          _finish([d for d in domains if d["segments"]], length))


        for name, builder in (("ECOD", ecod), ("TED", ted)):
            try:
                result = builder()
            except ExonViewError as error:
                result = _track(name, "", [], "error", error.message)
            if approximate and result["status"] == "ok":
                result["approximate"] = True
                result["origin"] += f" [approximate: {approximate}]"
            out[name] = result

        # Pfam comes from ENACTdb (isoform numbering, no structure needed)
        domains = []
        for i, d in enumerate(enact_domains):
            positions = {p for s, e in d["ranges"] for p in range(s, e + 1)}
            record = _record("Pfam", i, d["pfam"], d["name"], positions, observed, code=d["pfam"])
            record["colour"] = d.get("colour") or record["colour"]
            domains.append(record)
        out["Pfam"] = _track("Pfam", "ENACTdb Pfam annotation of this isoform", _finish(domains, length))

        return {name: out[name] for name in TRACKS}


# ----------------------------------------------------------------------
# Exons and domains
# ----------------------------------------------------------------------

def prevalence_of(exon_id):
    """G / A / F (third EUID field) of an exon, or None when the EUID cannot be decoded."""

    return decode_euid(exon_id).get("prevalence")


def prevalence_summary(exon_ids):
    """Counts and frequencies of the ENACT exon prevalence classes among `exon_ids`.

    G = constitutive, A = alternate, F = facultative. total = number of exons;
    frequency = count / total (None when total is 0). `other` collects any class that is not G, A or F,
    so that G + A + F + other == total always holds.
    """

    counts = {key: 0 for key in PREVALENCE}
    other = 0
    for exon_id in exon_ids:
        kind = prevalence_of(exon_id)
        if kind in counts:
            counts[kind] += 1
        else:
            other += 1

    total = sum(counts.values()) + other

    def freq(n):
        return round(n / total, 4) if total else None

    out = {"total": total, "other": other}
    for key in PREVALENCE:
        out[key] = {"count": counts[key], "frequency": freq(counts[key])}
    return out


def exon_domain_relations(tracks, exons):
    """Which exons form each domain, and which domains each exon takes part in.

    An exon "forms" a domain when at least one of its residues lies inside the domain; the G/A/F
    summary of a domain is taken over exactly those exons (the number of exons is the denominator).
    """

    owner = {}
    for e in exons:
        for p in range(e["start"], e["end"] + 1):
            owner[p] = e

    per_exon = {e["exon_id"]: [] for e in exons}
    rows = []

    for track in tracks.values():
        for d in track["domains"]:
            counts = {}
            for s, e in d["segments"]:
                for p in range(s, e + 1):
                    exon = owner.get(p)
                    if exon:
                        counts[exon["exon_id"]] = counts.get(exon["exon_id"], 0) + 1

            by_id = {e["exon_id"]: e for e in exons}
            parts = []
            for exon_id, n in sorted(counts.items(), key=lambda kv: by_id[kv[0]]["start"]):
                exon_length = by_id[exon_id]["end"] - by_id[exon_id]["start"] + 1
                parts.append({
                    "exon_id": exon_id, "overlap": n,
                    "exon_percent": round(100.0 * n / exon_length, 1),
                    "domain_percent": round(100.0 * n / d["length"], 1),
                    "whole_exon": n == exon_length,
                })
                per_exon[exon_id].append({"source": d["source"], "id": d["id"], "label": d["label"],
                                          "overlap": n, "domain_percent": round(100.0 * n / d["length"], 1)})

            relation = ("within one exon" if len(parts) == 1 and parts[0]["domain_percent"] == 100.0
                        else "mostly within one exon" if len(parts) == 1
                        else f"spans {len(parts)} exons" if parts else "outside the coding exons")

            rows.append({"source": d["source"], "id": d["id"], "label": d["label"], "colour": d["colour"],
                         "segments": d["segments"], "length": d["length"], "relation": relation,
                         "exons": parts, "observed_residues": d.get("observed_residues"),
                         "observed_percent": d.get("observed_percent"),
                         "prevalence": prevalence_summary(p["exon_id"] for p in parts)})

    return {"domains": rows, "per_exon": per_exon}
