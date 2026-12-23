"""Sequence comparison and exon classification against a structure.

Exon status (rule used by ExonView3D; adjust here if the definition changes):

    missing   no residue of the exon is observed in the structure
    complete  every residue observed and identical to the RefSeq protein
    partial   anything else (some residues absent, or some residues different)
"""

from Bio.Align import PairwiseAligner

COMPLETE = "complete"
PARTIAL = "partial"
MISSING = "missing"

# Opacity of the exon colour in the 3D view
OPACITY = {COMPLETE: 1.0, PARTIAL: 0.85, MISSING: 0.1}


def _aligner():
    aligner = PairwiseAligner()
    aligner.mode = "global"
    aligner.match_score = 2.0
    aligner.mismatch_score = -1.0
    aligner.open_gap_score = -10.0
    aligner.extend_gap_score = -0.5
    return aligner


def align_stats(query, target):
    """Pairwise (global) alignment of `query` onto `target`.

    identity  = identical / aligned positions
    coverage  = aligned positions / max(len(query), len(target))
    Coverage counts against the longer sequence, so 100 % identity with 100 % coverage
    means the two sequences are identical (a query that is merely a sub-sequence of the
    target, e.g. an isoform lacking an exon, does not reach 100 %).
    """

    query, target = query.upper(), target.upper()

    if not query or not target:
        return {"identity": 0.0, "coverage": 0.0, "aligned": 0, "identical": 0,
                "exact": False, "query_length": len(query), "target_length": len(target)}

    if query == target:
        n = len(query)
        return {"identity": 100.0, "coverage": 100.0, "aligned": n, "identical": n,
                "exact": True, "query_length": n, "target_length": n}

    alignment = _aligner().align(query, target)[0]
    aligned = identical = 0

    for (qs, qe), (ts, _te) in zip(*alignment.aligned):
        for k in range(qe - qs):
            aligned += 1
            identical += query[qs + k] == target[ts + k]

    return {
        "identity": 100.0 * identical / aligned if aligned else 0.0,
        "coverage": 100.0 * aligned / max(len(query), len(target)),
        "query_coverage": 100.0 * aligned / len(query),
        "target_coverage": 100.0 * aligned / len(target),
        "aligned": aligned, "identical": identical, "exact": False,
        "query_length": len(query), "target_length": len(target),
    }


def is_perfect(stats):
    return bool(stats) and stats["identity"] == 100.0 and stats["coverage"] == 100.0


# ----------------------------------------------------------------------
# Position maps: protein position (1-based) -> structure residue
# ----------------------------------------------------------------------

def pdb_position_map(entry, segments, protein_length):
    """Map isoform positions to PDB residues using PDBe/SIFTS segments (no alignment)."""

    positions = {}

    for seg in segments:

        asym = seg.get("struct_asym_id")
        start, end = seg.get("unp_start"), seg.get("unp_end")
        label_start = seg.get("label_start")

        if asym is None or start is None or end is None or label_start is None:
            continue

        for p in range(int(start), int(end) + 1):

            if not 1 <= p <= protein_length:
                continue

            label = int(label_start) + (p - int(start))

            if seg.get("label_end") is not None and label > int(seg["label_end"]):
                break

            observed, letter = entry.residue(asym, label)

            positions[p] = {
                "asym": asym,
                "auth_asym": entry.asym_auth.get(asym, seg.get("chain_id")),
                "label_seq": label,
                "observed": observed,
                "aa": letter,
            }

    return positions


def identity_position_map(protein_sequence, asym="A"):
    """Positions of a full-length model whose numbering equals the protein (AlphaFold DB)."""

    return {
        p: {"asym": asym, "auth_asym": asym, "label_seq": p, "observed": True, "aa": aa}
        for p, aa in enumerate(protein_sequence, start=1)
    }


# ----------------------------------------------------------------------
# Exon classification
# ----------------------------------------------------------------------

def classify_exons(exons, protein_sequence, position_map):
    """Per-exon coverage, identity and status, plus residue segments for the 3D view."""

    results = []
    counts = {COMPLETE: 0, PARTIAL: 0, MISSING: 0}
    total_observed = total_identical = 0

    for exon in exons:

        observed = identical = 0
        segments = []

        for p in range(exon["start"], exon["end"] + 1):

            m = position_map.get(p)

            if not m or not m["observed"]:
                continue

            observed += 1
            same = m["aa"] == protein_sequence[p - 1]
            identical += same

            last = segments[-1] if segments else None

            if (last and last["label_asym_id"] == m["asym"]
                    and m["label_seq"] == last["end"] + 1
                    and p == last["protein_end"] + 1):
                last["end"] = m["label_seq"]
                last["protein_end"] = p
            else:
                segments.append({
                    "label_asym_id": m["asym"], "auth_asym_id": m["auth_asym"],
                    "start": m["label_seq"], "end": m["label_seq"],
                    "protein_start": p, "protein_end": p,
                })

        length = exon["end"] - exon["start"] + 1
        coverage = 100.0 * observed / length if length else 0.0
        identity = 100.0 * identical / observed if observed else None

        if observed == 0:
            status = MISSING
        elif observed == length and identical == length:
            status = COMPLETE
        else:
            status = PARTIAL

        counts[status] += 1
        total_observed += observed
        total_identical += identical

        results.append({
            "exon_id": exon["exon_id"],
            "status": status,
            "opacity": OPACITY[status],
            "length": length,
            "observed_residues": observed,
            "identical_residues": identical,
            "coverage_percent": round(coverage, 2),
            "identity_percent": None if identity is None else round(identity, 2),
            "segments": segments,
        })

    protein_length = len(protein_sequence)

    summary = {
        "counts": counts,
        "observed_residues": total_observed,
        "protein_length": protein_length,
        "coverage_percent": round(100.0 * total_observed / protein_length, 2) if protein_length else 0.0,
        "identity_percent": round(100.0 * total_identical / total_observed, 2) if total_observed else None,
    }

    return results, summary


# ----------------------------------------------------------------------
# Alignment-based position map (AlphaFold models that differ from the isoform)
# ----------------------------------------------------------------------

def alignment_position_map(protein_sequence, model_sequence, asym="A"):
    """Positions of an isoform on a model whose sequence is not identical, from a pairwise alignment.

    Only aligned residues are returned (the rest of the isoform has no counterpart in the model and is
    classified as not observed). `aa` is the model's residue, so that a substitution makes the exon partial.
    """

    query, target = protein_sequence.upper(), model_sequence.upper()
    positions = {}

    if not query or not target:
        return positions

    alignment = _aligner().align(query, target)[0]

    for (qs, qe), (ts, _te) in zip(*alignment.aligned):
        for k in range(int(qe) - int(qs)):
            p, q = int(qs) + k + 1, int(ts) + k + 1
            positions[p] = {"asym": asym, "auth_asym": asym, "label_seq": q, "observed": True, "aa": target[q - 1]}

    return positions


def runs_from_positions(position_map):
    """Contiguous runs (isoform position -> structure label_seq_id) of a position map."""

    runs = []

    for p in sorted(position_map):
        m = position_map[p]
        last = runs[-1] if runs else None
        if (last and last["asym"] == m["asym"] and p == last["protein_end"] + 1
                and m["label_seq"] == last["label_end"] + 1):
            last["protein_end"], last["label_end"] = p, m["label_seq"]
        else:
            runs.append({"asym": m["asym"], "auth_asym": m["auth_asym"], "protein_start": p, "protein_end": p,
                         "label_start": m["label_seq"], "label_end": m["label_seq"]})

    return runs


# ----------------------------------------------------------------------
# End-to-end alignment of two isoforms (superposition mode 1)
# ----------------------------------------------------------------------

GLOBAL_ALIGNMENT = {"matrix": "BLOSUM62", "open": -10.0, "extend": -0.5}


def global_alignment_pairs(sequence_a, sequence_b):
    """Global (Needleman-Wunsch type, affine gaps) alignment of two protein sequences.

    Returns the aligned position pairs (1-based, one in each sequence) and the alignment statistics.
    """

    from Bio.Align import PairwiseAligner, substitution_matrices

    a, b = sequence_a.upper(), sequence_b.upper()
    aligner = PairwiseAligner()
    aligner.mode = "global"
    aligner.substitution_matrix = substitution_matrices.load(GLOBAL_ALIGNMENT["matrix"])
    aligner.open_gap_score = GLOBAL_ALIGNMENT["open"]
    aligner.extend_gap_score = GLOBAL_ALIGNMENT["extend"]

    pairs, identical = [], 0

    if a and b:
        alignment = aligner.align(a, b)[0]
        for (a_start, a_end), (b_start, _b_end) in zip(*alignment.aligned):
            for k in range(int(a_end) - int(a_start)):
                i, j = int(a_start) + k + 1, int(b_start) + k + 1
                pairs.append([i, j])
                identical += a[i - 1] == b[j - 1]

    return {
        "pairs": pairs, "aligned": len(pairs), "identical": identical,
        "identity": round(100.0 * identical / len(pairs), 2) if pairs else 0.0,
        "length_a": len(a), "length_b": len(b),
        "method": f"global alignment (Needleman-Wunsch with affine gaps), {GLOBAL_ALIGNMENT['matrix']}, "
                  f"gap open {GLOBAL_ALIGNMENT['open']:g}, extend {GLOBAL_ALIGNMENT['extend']:g}",
    }
