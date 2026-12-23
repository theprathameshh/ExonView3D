"""Everything ENACTdb provides for a gene, in one structure (and as flat tables).

`build_export(raw)` takes the ENACTdb gene record exactly as the server sent it and returns it
decoded but not reduced: every field of the gene, of every transcript and of every exon is kept
under its ENACTdb name, next to the decoded EUID, the parsed domain / secondary-structure strings,
the exon-to-transcript membership and the per-transcript domain, disorder and secondary-structure
sequences of every exon. The untouched record is included as `raw`.

Nothing here talks to the network, so it can be tested on a saved record.
"""

from .colours import gene_exon_colours
from .euid import (
    decode_euid, parse_counts, parse_domains, parse_secondary_structure,
)
from .ranking import transcript_sort_key

# Fields of an ENACTdb transcript, gene and exon record that are decoded further below.
TRANSCRIPT_KEYS = (
    "tId", "id", "swissprot", "length", "pi", "structured_count_disp", "structured_count_ssp",
    "exonsIds", "exonscount", "unique_domC", "total_domC", "exonscountUTMRD", "exonscountAG",
    "domains", "exonsRegion", "secondaryStructure",
)


def _symbol(name):
    symbol, _, description = str(name).partition(" ")
    return symbol, description.strip()


def parse_regions(text):
    """Every entry of an ENACTdb `exonsRegion` string, including entries without amino acids.

    'U.-2.A.1.0.0$1,1,4,1,114_D.1.A.2.0.0$1,25,1' ->
    [{'exon_id': 'U.-2.A.1.0.0', 'fields': [1, 1, 4, 1, 114], ...}, ...]
    The meaning of the third number (flag) and of the two extra numbers is ENACTdb's; they are passed on as given.
    """

    out = []
    for order, region in enumerate(str(text or "").split("_")):
        if "$" not in region:
            continue
        exon_id, coordinates = region.split("$", 1)
        numbers = [int(n) for n in coordinates.split(",") if n.strip() != ""]
        out.append({
            "order": order, "exon_id": exon_id, "fields": numbers,
            "protein_start": numbers[0] if len(numbers) > 0 else None,
            "protein_end": numbers[1] if len(numbers) > 1 else None,
            "flag": numbers[2] if len(numbers) > 2 else None,
            "extra_fields": numbers[3:],
        })
    return out


def build_export(raw):

    symbol, description = _symbol(raw.get("name", ""))
    exons_raw = raw.get("exonsGenes", [])
    transcripts_raw = sorted(raw.get("trans", []), key=lambda t: transcript_sort_key(t.get("tId")))
    codes = {c.get("code"): c for c in raw.get("domainCod", [])}
    by_internal = {str(e.get("id")): e for e in exons_raw}
    by_id = {e.get("exId"): e for e in exons_raw}
    internal_to_tid = {str(t.get("id")): t.get("tId") for t in transcripts_raw}
    colours = gene_exon_colours(by_id)

    # ---- transcripts ---------------------------------------------------
    transcripts = []
    for t in transcripts_raw:
        regions = parse_regions(t.get("exonsRegion"))
        listed = [x for x in str(t.get("exonsIds") or "").split(",") if x != ""]
        scopes = parse_counts(t.get("exonscountUTMRD"))
        prevalence = parse_counts(t.get("exonscountAG"))

        # prevalence and scope counted from the regions themselves, to compare with ENACTdb's own counts
        counted_prevalence = {"G": 0, "A": 0, "F": 0}
        counted_scope = {}
        retentions = 0
        for r in regions:
            d = decode_euid(r["exon_id"])
            if d.get("kind") == "intron_retention":
                retentions += 1
                counted_scope["R"] = counted_scope.get("R", 0) + 1
                continue
            if d.get("kind") != "exon":
                continue
            counted_prevalence[d["prevalence"]] = counted_prevalence.get(d["prevalence"], 0) + 1
            counted_scope[d["global_scope"]] = counted_scope.get(d["global_scope"], 0) + 1

        transcripts.append({
            "fields": {k: t.get(k) for k in t},                   # every ENACTdb field, verbatim
            "transcript_id": t.get("tId"),
            "enact_transcript_id": t.get("id"),
            "uniprot_listed": t.get("swissprot") if t.get("swissprot") not in (False, None, "", "False") else None,
            "protein_length": t.get("length"),
            "exon_count_listed": t.get("exonscount"),
            "exon_ids_listed": [by_internal[x]["exId"] if x in by_internal else None for x in listed],
            "exon_scope_counts": scopes,
            "exon_prevalence_counts": prevalence,
            "exon_prevalence_counted_from_regions": counted_prevalence,
            "exon_scope_counted_from_regions": counted_scope,
            "intron_retention_regions": retentions,
            "domains": [{**d, "code": codes_by_pfam(codes, d["pfam"])} for d in parse_domains(t.get("domains"))],
            "secondary_structure": parse_secondary_structure(t.get("secondaryStructure")),
            "regions": [{**r, "euid": decode_euid(r["exon_id"]),
                         "has_amino_acids": bool((by_id.get(r["exon_id"]) or {}).get("aaseq"))} for r in regions],
        })

    # ---- exons ---------------------------------------------------------
    membership = {}
    for t in transcripts:
        for r in t["regions"]:
            membership.setdefault(r["exon_id"], []).append(t["transcript_id"])

    exons = []
    for e in sorted(exons_raw, key=lambda x: x.get("exId", "")):
        per_transcript = {}
        for kind, key, seq_key in (("domain", "exonsDom", "domseq"), ("disorder", "exonsDis", "disseq"),
                                   ("secondary_structure", "exonsSS", "ssseq")):
            for item in e.get(key) or []:
                for internal in str(item.get("list_trans_fk", "")).split(","):
                    tid = internal_to_tid.get(internal.strip())
                    if tid:
                        per_transcript.setdefault(tid, {})[kind] = item.get(seq_key)
        exons.append({
            "fields": dict(e),                                    # every ENACTdb field, verbatim
            "exon_id": e.get("exId"),
            "euid": decode_euid(e.get("exId")),
            "colour": colours.get(e.get("exId")),
            "amino_acids": e.get("aaseq"),
            "length": e.get("length"),
            "weighted_inclusion_frequency": e.get("wef"),
            "genomic": {"raw_start": e.get("rawst"), "raw_end": e.get("rawend"),
                        "coding_start": e.get("codst"), "coding_end": e.get("codend")},
            "in_transcripts": sorted(set(membership.get(e.get("exId"), [])), key=transcript_sort_key),
            "per_transcript_sequences": per_transcript,
        })

    return {
        "source": "ENACTdb",
        "gene": {
            "name": raw.get("name"), "symbol": symbol, "description": description,
            "enact_gene_id": raw.get("id"), "ncbi_gene_id": raw.get("entrezid"),
            "organism": raw.get("organism"), "taxid": raw.get("txid"),
            "transcripts": len(transcripts), "exon_records": len(exons),
            "other_fields": {k: v for k, v in raw.items() if k not in ("trans", "exonsGenes", "domainCod")},
        },
        "domain_codes": raw.get("domainCod", []),
        "transcripts": transcripts,
        "exons": exons,
        "raw": raw,
    }


def codes_by_pfam(codes, pfam):
    for item in codes.values():
        if item.get("name") == pfam:
            return item.get("code")
    return None


# ----------------------------------------------------------------------
# Flat tables
# ----------------------------------------------------------------------

def _join(values):
    return ";".join(str(v) for v in values)


def tables(export):
    """{table name: (headers, rows)}: the export as tab-separated tables, one row per item."""

    gene = export["gene"]
    out = {}

    out["gene"] = (["field", "value"], [[k, v] for k, v in (
        ("name", gene["name"]), ("symbol", gene["symbol"]), ("description", gene["description"]),
        ("enact_gene_id", gene["enact_gene_id"]), ("ncbi_gene_id", gene["ncbi_gene_id"]),
        ("organism", gene["organism"]), ("taxid", gene["taxid"]),
        ("transcripts", gene["transcripts"]), ("exon_records", gene["exon_records"]),
    )])

    out["domain_codes"] = (["code", "pfam", "domain", "colour"],
                           [[c.get("code"), c.get("name"), c.get("dId"), c.get("color")] for c in export["domain_codes"]])

    t_headers = ["transcript_id", "enact_transcript_id", "uniprot_listed", "protein_length", "pi",
                 "structured_percent_disordered", "structured_percent_secondary", "exon_count_listed",
                 "exon_regions", "unique_domains", "total_domains", "scopes_U", "scopes_D", "scopes_T",
                 "scopes_M", "scopes_R", "prevalence_G", "prevalence_A", "prevalence_F",
                 "counted_G", "counted_A", "counted_F", "exon_ids_listed", "domains_raw", "secondary_structure_raw"]
    rows = []
    for t in export["transcripts"]:
        f = t["fields"]
        sc, pv, cp = t["exon_scope_counts"], t["exon_prevalence_counts"], t["exon_prevalence_counted_from_regions"]
        rows.append([t["transcript_id"], t["enact_transcript_id"], t["uniprot_listed"] or "", t["protein_length"],
                     f.get("pi"), f.get("structured_count_disp"), f.get("structured_count_ssp"), t["exon_count_listed"],
                     len(t["regions"]), f.get("unique_domC"), f.get("total_domC"),
                     sc.get("U", ""), sc.get("D", ""), sc.get("T", ""), sc.get("M", ""), sc.get("R", ""),
                     pv.get("G", ""), pv.get("A", ""), pv.get("F", ""), cp.get("G", ""), cp.get("A", ""), cp.get("F", ""),
                     _join(x or "?" for x in t["exon_ids_listed"]), f.get("domains") or "", f.get("secondaryStructure") or ""])
    out["transcripts"] = (t_headers, rows)

    rows = []
    for t in export["transcripts"]:
        for r in t["regions"]:
            d = r["euid"]
            rows.append([t["transcript_id"], r["order"] + 1, r["exon_id"], r["protein_start"], r["protein_end"],
                         r["flag"], _join(r["extra_fields"]), d.get("global_scope", ""), d.get("local_scope", ""),
                         d.get("prevalence", ""), d.get("ordinal", ""), d.get("splice_type", ""),
                         d.get("splice_count", ""), int(r["has_amino_acids"])])
    out["transcript_exon_regions"] = (
        ["transcript_id", "region_order", "exon_id", "protein_start", "protein_end", "flag", "extra_fields",
         "global_scope", "local_scope", "prevalence", "ordinal", "splice_type", "splice_variants", "has_amino_acids"], rows)

    rows = []
    for e in export["exons"]:
        d, g, f = e["euid"], e["genomic"], e["fields"]
        rows.append([e["exon_id"], f.get("id"), d.get("global_scope", ""), d.get("global_scope_text", ""),
                     d.get("local_scope", ""), d.get("local_scope_text", ""), d.get("prevalence", ""),
                     d.get("prevalence_text", ""), d.get("ordinal", ""), d.get("splice_type", ""),
                     d.get("splice_text", ""), d.get("splice_count", ""), e["length"], e["amino_acids"] or "",
                     e["weighted_inclusion_frequency"], f.get("parent"), f.get("sstype"),
                     g["raw_start"], g["raw_end"], g["coding_start"], g["coding_end"],
                     len(e["in_transcripts"]), _join(e["in_transcripts"]), e["colour"]])
    out["exons"] = (
        ["exon_id", "enact_exon_record_id", "global_scope", "global_scope_text", "local_scope", "local_scope_text",
         "prevalence", "prevalence_text", "ordinal", "splice_type", "splice_text", "splice_variants", "length_aa",
         "amino_acids", "weighted_inclusion_frequency", "parent", "splice_site_type_code", "genomic_raw_start",
         "genomic_raw_end", "genomic_coding_start", "genomic_coding_end", "transcripts_n", "transcripts", "colour"], rows)

    rows = []
    for e in export["exons"]:
        for tid, seqs in sorted(e["per_transcript_sequences"].items(), key=lambda kv: transcript_sort_key(kv[0])):
            rows.append([e["exon_id"], tid, seqs.get("domain", ""), seqs.get("disorder", ""),
                         seqs.get("secondary_structure", "")])
    out["exon_sequences_per_transcript"] = (
        ["exon_id", "transcript_id", "domain_sequence", "disorder_sequence", "secondary_structure_sequence"], rows)

    rows = []
    for t in export["transcripts"]:
        for d in t["domains"]:
            rows.append([t["transcript_id"], d["name"], d["pfam"], d["colour"],
                         _join(f"{a}-{b}" for a, b in d["ranges"])])
    out["transcript_domains"] = (["transcript_id", "domain", "pfam", "colour", "ranges"], rows)

    rows = []
    for t in export["transcripts"]:
        for kind, ranges in t["secondary_structure"].items():
            for a, b in ranges:
                rows.append([t["transcript_id"], {"H": "helix", "E": "strand", "D": "disordered"}[kind], a, b])
    out["transcript_secondary_structure"] = (["transcript_id", "type", "start", "end"], rows)

    return out


def write_tables(export, directory):
    """Write every table as <directory>/<name>.tsv and the whole export as enactdb_full.json; returns the paths."""

    import csv
    import json
    from pathlib import Path

    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    paths = []

    for name, (headers, rows) in tables(export).items():
        path = directory / f"{name}.tsv"
        with open(path, "w", newline="") as handle:
            writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
            writer.writerow(headers)
            writer.writerows(rows)
        paths.append(path)

    path = directory / "enactdb_full.json"
    path.write_text(json.dumps(export, indent=2, ensure_ascii=False))
    paths.append(path)

    return paths
