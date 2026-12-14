"""Plain-text tables echoed in the terminal (CLI and server log)."""


def table(headers, rows):

    widths = [len(h) for h in headers]
    for row in rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(str(cell)))

    def line(cells):
        return "  ".join(str(c).ljust(widths[i]) for i, c in enumerate(cells)).rstrip()

    return "\n".join([line(headers), line(["-" * w for w in widths])] + [line(r) for r in rows])


def _pct(value):
    return "-" if value is None else f"{value:g}"


def format_gene_mapping(mapping):

    gene = mapping["gene"]
    summary = mapping["summary"]
    out = [
        f"{gene['symbol']}  {gene['description']}",
        f"NCBI Gene ID {gene['gene_id']}  |  {gene['organism']}  |  "
        f"{summary['isoforms']} RefSeq isoforms in ENACTdb",
        f"UniProt entries used: " + (", ".join(
            f"{e['accession']}{' (reviewed)' if e['reviewed'] else ''}" for e in mapping["uniprot_entries"]) or "none"),
    ]

    if mapping.get("uniprot_error"):
        out.append(f"UniProt warning: {mapping['uniprot_error']}")

    rows = []
    for r in mapping["isoforms"]:
        s1 = r["step1"]
        best = s1.get("best") or {}
        declared = (s1.get("declared") or {}).get("uniprot_isoform", "-")
        rows.append((
            r["transcript_id"], r["protein_length"], r["number_of_exons"],
            r.get("enact_uniprot_id") or "-", declared, best.get("accession", "-"),
            _pct(best.get("identity")), _pct(best.get("coverage")), s1["status"].upper(),
        ))
    out += ["", "STEP 1  RefSeq isoform -> UniProt isoform (pairwise alignment; exon colouring needs 100% / 100%)",
            table(("REFSEQ", "AA", "EXONS", "ENACTDB_UP", "UNIPROT_DECLARES", "UNIPROT_BEST", "ID%", "COV%", "STEP1"), rows)]

    rows = []
    for r in mapping["isoforms"]:
        s2 = r["step2"]
        best = s2.get("best") or {}
        rows.append((
            r["transcript_id"], s2.get("accession", "-"), s2.get("count", "-"),
            f"{best['pdb_id']}:{best['chain_id']}" if best else "-",
            _pct(best.get("coverage")) if best else "-",
            _pct(best.get("resolution")) if best else "-", s2["status"].upper(),
        ))
    out += ["", "STEP 2  UniProt isoform -> PDB entries (PDBe/SIFTS mapping, no alignment)",
            table(("REFSEQ", "UNIPROT", "PDB_CHAINS", "BEST_PDB", "PDBE_COV", "RES(A)", "STEP2"), rows)]

    rows = []
    for r in mapping["isoforms"]:
        s3 = r["step3"]
        best = s3.get("best") or {}
        rows.append((
            r["transcript_id"], best.get("model_id", "-"), best.get("accession", "-"),
            _pct(best.get("identity")), _pct(best.get("coverage")), s3["status"].upper(),
            (r["structure"]["source"] or "none").upper(),
        ))
    out += ["", "STEP 3  AlphaFold DB (checked for isoforms that failed step 1 or have no PDB entry)",
            table(("REFSEQ", "AF_MODEL", "AF_ACCESSION", "ID%", "COV%", "STEP3", "STRUCTURE"), rows)]

    out += ["", f"Summary: {summary['uniprot_perfect']}/{summary['isoforms']} isoforms identical to a UniProt isoform; "
                f"{summary['with_pdb']} with PDB entries; {summary['with_alphafold']} with an exact AlphaFold model."]

    for item in mapping.get("skipped_transcripts", []):
        out.append(f"Skipped {item['transcript_id']}: {item['message']}")

    return "\n".join(out)


def format_structures(result):

    out = [f"\nStructures for {result['transcript_id']}"]

    rows = []
    for c in result["pdb"]:
        counts = c.get("counts") or {}
        rows.append((
            f"{c['pdb_id']}:{c['chain_id']}", c.get("method") or "-", _pct(c.get("resolution")),
            _pct(c.get("coverage")),
            (c.get("status") or "not evaluated") if c.get("evaluated") else "not evaluated",
            _pct(c.get("coverage_percent")), _pct(c.get("identity_percent")),
            f"{counts.get('complete', '-')}/{counts.get('partial', '-')}/{counts.get('missing', '-')}"
            if counts else "-",
        ))

    if rows:
        out.append(table(("PDB:CHAIN", "METHOD", "RES(A)", "PDBE_COV", "EVALUATION", "OBS_COV%", "ID%",
                          "COMPL/PART/MISS"), rows))
        out.append(f"({result['evaluated']} of {len(rows)} candidates evaluated; "
                   "ranked by PDBe coverage, then resolution)")
    else:
        out.append("No PDB candidates.")

    af = result.get("alphafold")
    if af:
        out.append(f"AlphaFold DB: {af['model_id']} ({af['accession']}) identity {af['identity']}%, coverage {af['coverage']}%")

    sel = result.get("selected")
    out.append("Selected: " + (f"{sel['source']} {sel['id']} chain {sel['chain']}" if sel else "none"))

    return "\n".join(out)


def format_exons(detail, evaluation):

    status = {e["exon_id"]: e for e in (evaluation or {}).get("exons", [])}

    rows = []
    for exon in detail["exons"]:
        ev = status.get(exon["exon_id"])
        segments = ", ".join(f"{s['label_asym_id']}:{s['start']}-{s['end']}" for s in ev["segments"]) if ev else "-"
        rows.append((
            exon["exon_id"], f"{exon['protein_start']}-{exon['protein_end']}", exon["protein_length"],
            ev["status"].upper() if ev else "-", _pct(ev["coverage_percent"]) if ev else "-",
            _pct(ev["identity_percent"]) if ev else "-", segments or "-", exon["colour"],
        ))

    header = [f"\nExons of {detail['transcript']['transcript_id']}"]
    if evaluation and evaluation.get("status") == "ok":
        c = evaluation["counts"]
        header.append(
            f"Structure {evaluation['source']} {evaluation['id']} chain {evaluation['chain']}: "
            f"coverage {evaluation['coverage_percent']}%, identity {_pct(evaluation['identity_percent'])}%; "
            f"{c['complete']} complete, {c['partial']} partial, {c['missing']} missing exons")
    elif evaluation:
        header.append(f"Structure not usable: {evaluation.get('message')}")

    return "\n".join(header + [table(
        ("EXON", "PROTEIN", "AA", "STATUS", "COV%", "ID%", "STRUCTURE (label_asym:seq)", "COLOUR"), rows)])


def format_domains(result):

    out = [f"\nDomains of {result['transcript_id']}"
           + (f" on {result['structure']['source']} {result['structure']['id']} chain {result['structure']['chain']}"
              if result.get("structure") else " (no structure shown)")]

    for name, track in result["tracks"].items():
        out.append(f"\n{name}: {track['status']}" + (f"  ({track['origin']})" if track.get("origin") else "")
                   + (f"  {track['message']}" if track.get("message") else ""))

    rows = []
    for d in result["domains"]:
        exons = ", ".join(
            f"{e['exon_id'].split('.')[3]}{'' if e['whole_exon'] else '*'}({e['overlap']})" for e in d["exons"])
        rows.append((
            d["source"], d["id"], d["label"][:34], ",".join(f"{s}-{e}" for s, e in d["segments"]), d["length"],
            d["relation"], exons or "-",
            "-" if d.get("observed_percent") is None else f"{d['observed_percent']:g}"))

    if rows:
        out += ["", table(("TRACK", "DOMAIN", "NAME", "RESIDUES", "AA", "EXONS", "EXON(OVERLAP AA)", "IN_STRUCT%"), rows),
                "Exon numbers are the EUID ordinals; * marks an exon only partly inside the domain."]
    return "\n".join(out)
