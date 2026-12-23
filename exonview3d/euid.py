"""Decoding of ENACT Exon Unique Identifiers (EUIDs) and ENACTdb annotation strings."""

import re

GLOBAL_SCOPE = {
    "T": "translated (coding in every transcript)",
    "U": "untranslated (UTR in every transcript)",
    "D": "dual (coding in some transcripts, UTR in others)",
    "M": "micro (1 nt coding exon)",
    "R": "intron retention",
}
PREVALENCE = {
    "G": "constitutive",
    "A": "alternate",
    "F": "facultative (present in all isoforms, with splice-site variants)",
}
SPLICE = {
    "0": "reference (anchor) exon",
    "n": "alternate 5' splice site",
    "c": "alternate 3' splice site",
    "b": "alternate 5' and 3' splice sites",
}


def _local_scope(text):
    try:
        value = int(text)
    except ValueError:
        return text
    if value == -2:
        return "no amino acids (UTR)"
    if value == -1:
        return "coding coordinates, no amino acids (upstream stop)"
    if value == 0:
        return "1 nt coding placeholder"
    if value == 1:
        return "reference amino acid sequence"
    return f"amino acid variant {value}"


def decode_euid(euid):
    """Split an EUID into its ENACT blocks. Intron-retention IDs (R:1:EUID:0:EUID) are supported."""

    text = str(euid)

    if text.startswith("R:"):
        parts = text.split(":")
        if len(parts) == 5:
            return {
                "kind": "intron_retention",
                "euid": text,
                "global_scope": "R",
                "global_scope_text": GLOBAL_SCOPE["R"],
                "local_scope": parts[1],
                "local_scope_text": _local_scope(parts[1]),
                "retention_start": decode_euid(parts[2]),
                "retention_index": parts[3],
                "retention_end": decode_euid(parts[4]),
            }

    fields = text.split(".")

    if len(fields) != 6:
        return {"kind": "unknown", "euid": text}

    scope, local, prevalence, ordinal, splice, count = fields

    return {
        "kind": "exon",
        "euid": text,
        "global_scope": scope,
        "global_scope_text": GLOBAL_SCOPE.get(scope, scope),
        "local_scope": local,
        "local_scope_text": _local_scope(local),
        "prevalence": prevalence,
        "prevalence_text": PREVALENCE.get(prevalence, prevalence),
        "ordinal": int(ordinal) if ordinal.isdigit() else ordinal,
        "splice_type": splice,
        "splice_text": SPLICE.get(splice, splice),
        "splice_count": int(count) if count.isdigit() else count,
    }


def parse_counts(text):
    """'U:0, D:1, T:14' -> {'U': 0, 'D': 1, 'T': 14}."""

    out = {}
    for key, value in re.findall(r"([A-Za-z]+):\s*(-?\d+)", str(text or "")):
        out[key] = int(value)
    return out


def _ranges(text):
    """'124,125_149,156_2363' -> [[124,125],[149,156],[2363,2363]]."""

    out = []
    for token in str(text).split("_"):
        numbers = [int(n) for n in re.findall(r"\d+", token)]
        if len(numbers) >= 2:
            out.append([numbers[0], numbers[1]])
        elif len(numbers) == 1:
            out.append([numbers[0], numbers[0]])
    return out


def parse_secondary_structure(text):
    """'H:1,2363-E-D:124,125_149,156' -> {'H': [[1,2363]], 'E': [], 'D': [[124,125],[149,156]]}."""

    out = {"H": [], "E": [], "D": []}
    for part in str(text or "").split("-"):
        part = part.strip()
        if not part or part[0] not in out:
            continue
        out[part[0]] = _ranges(part[2:]) if ":" in part else []
    return out


def parse_domains(text):
    """'dsrm,PF00035.29,#cf0bf1:513,578_624,689' -> [{name, pfam, colour, ranges}]."""

    domains = []
    for chunk in str(text or "").split("$"):
        if ":" not in chunk:
            continue
        head, ranges = chunk.split(":", 1)
        parts = head.split(",")
        if len(parts) < 3:
            continue
        domains.append({
            "name": parts[0], "pfam": parts[1], "colour": parts[2],
            "ranges": _ranges(ranges),
        })
    return domains
