"""Ordering rules used throughout ExonView3D (pure functions, no network).

* Experimental method of a PDB entry: X-ray diffraction first, then electron microscopy, then NMR.
* RefSeq protein accessions: curated NP_ records before predicted XP_ records.
"""

import re

# ----------------------------------------------------------------------
# PDB entries
# ----------------------------------------------------------------------

METHOD_ORDER = (
    ("X-ray diffraction", 0),
    ("Electron microscopy", 1),
    ("NMR", 2),
)


def method_class(method):
    """'X-ray diffraction' | 'Electron microscopy' | 'NMR' | 'Other' | 'Unknown' for a PDBe method string."""

    text = str(method or "").strip().lower()

    if not text:
        return "Unknown"
    if "x-ray" in text or "xray" in text:
        return "X-ray diffraction"
    if "electron" in text:                     # electron microscopy, electron crystallography, tomography
        return "Electron microscopy"
    if "nmr" in text:                          # solution NMR, solid-state NMR
        return "NMR"
    return "Other"


def method_rank(method):
    """0 = X-ray diffraction, 1 = electron microscopy, 2 = NMR, 3 = any other method, 4 = unknown."""

    kind = method_class(method)
    for name, rank in METHOD_ORDER:
        if name == kind:
            return rank
    return 3 if kind == "Other" else 4


def pdb_candidate_key(candidate):
    """Sort key for a PDBe best_structures row: method first, then PDBe coverage, then resolution."""

    resolution = candidate.get("resolution")
    return (
        method_rank(candidate.get("method")),
        -(candidate.get("coverage") or 0),
        resolution if resolution is not None else 99.0,
        candidate.get("pdb_id") or "",
        str(candidate.get("chain_id") or ""),
    )


def rank_pdb_candidates(candidates):
    return sorted(candidates, key=pdb_candidate_key)


def dedupe_chains(rows):
    """One row per (PDB entry, chain).

    PDBe can list the same chain more than once (one row per UniProt segment). The row with the highest
    coverage is kept and the number of rows that were merged is recorded in `rows_merged`.
    """

    best, merged = {}, {}

    for row in rows:
        key = (row.get("pdb_id"), row.get("chain_id"))
        merged[key] = merged.get(key, 0) + 1
        if key not in best or (row.get("coverage") or 0) > (best[key].get("coverage") or 0):
            best[key] = row

    return [{**row, "rows_merged": merged[key]} for key, row in best.items()]


def chain_counts(rows):
    """{'chains': distinct (entry, chain), 'entries': distinct entries, 'by_method': {class: chains}}."""

    chains = {(r.get("pdb_id"), r.get("chain_id")) for r in rows}
    by_method = {}
    seen = {}

    for r in rows:
        seen[(r.get("pdb_id"), r.get("chain_id"))] = method_class(r.get("method"))
    for kind in seen.values():
        by_method[kind] = by_method.get(kind, 0) + 1

    return {
        "chains": len(chains),
        "entries": len({r.get("pdb_id") for r in rows}),
        "by_method": dict(sorted(by_method.items(), key=lambda kv: (method_rank(kv[0]), kv[0]))),
    }


# ----------------------------------------------------------------------
# RefSeq accessions
# ----------------------------------------------------------------------

_ACCESSION = re.compile(r"^([A-Za-z]{2})_0*(\d+)(?:\.(\d+))?$")
_PREFIX_RANK = {"NP": 0, "XP": 1, "YP": 2, "WP": 3}


def transcript_sort_key(accession):
    """NP_ isoforms first, then XP_, then anything else; inside a group by accession number and version."""

    text = str(accession or "")
    match = _ACCESSION.match(text)

    if not match:
        return (9, 0, 0, text)

    prefix, number, version = match.group(1).upper(), int(match.group(2)), int(match.group(3) or 0)
    return (_PREFIX_RANK.get(prefix, 8), number, version, text)
