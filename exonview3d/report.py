"""Plain-text tables echoed in the terminal (CLI and server log)."""


def table(headers, rows):

    widths = [len(h) for h in headers]
    for row in rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(str(cell)))

    def line(cells):
        return "  ".join(str(c).ljust(widths[i]) for i, c in enumerate(cells)).rstrip()

    return "\n".join([line(headers), line(["-" * w for w in widths])] + [line(r) for r in rows])


def _methods(by_method):
    short = {"X-ray diffraction": "XRD", "Electron microscopy": "EM", "NMR": "NMR", "Other": "other", "Unknown": "?"}
    return " ".join(f"{short.get(k, k)}:{v}" for k, v in (by_method or {}).items()) or "-"


def format_checks(checks, title="Checks"):
    """One line per failed check, and a count of the passed ones."""

    if not checks:
        return ""
    lines = [f"{title}: {checks['passed']} passed, {checks['failed']} failed"]
    lines += [f"  FAILED  {i['check']}  ({i['message']})" for i in checks["items"] if not i["ok"]]
    return "\n".join(lines)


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
            r["transcript_id"], s2.get("accession", "-"), s2.get("count", "-"), s2.get("entries", "-"),
            _methods(s2.get("by_method")),
            f"{best['pdb_id']}:{best['chain_id']}" if best else "-", (best.get("method") or "-") if best else "-",
            _pct(best.get("coverage")) if best else "-",
            _pct(best.get("resolution")) if best else "-", s2["status"].upper(),
        ))
    out += ["", "STEP 2  UniProt isoform -> PDB entries (PDBe/SIFTS mapping, no alignment; X-ray, then EM, then NMR)",
            table(("REFSEQ", "UNIPROT", "CHAINS", "ENTRIES", "CHAINS_BY_METHOD", "BEST_PDB", "METHOD", "PDBE_COV", "RES(A)", "STEP2"), rows)]

    rows = []
    for r in mapping["isoforms"]:
        s3 = r["step3"]
        best = s3.get("best") or {}
        rows.append((
            r["transcript_id"], best.get("model_id", "-"), best.get("accession", "-"),
            _pct(best.get("identity")), _pct(best.get("coverage")), s3["status"].upper(),
            (r["structure"]["source"] or "none").upper(),
        ))
    out += ["", "STEP 3  AlphaFold DB (every isoform; AVAILABLE = identical model, APPROXIMATE = closest model, coloured through an alignment)",
            table(("REFSEQ", "AF_MODEL", "AF_ACCESSION", "ID%", "COV%", "STEP3", "STRUCTURE"), rows)]

    out += ["", f"Summary: {summary['uniprot_perfect']}/{summary['isoforms']} isoforms identical to a UniProt isoform; "
                f"{summary['with_pdb']} with PDB entries; {summary['with_alphafold']} with an identical AlphaFold model; "
                f"{summary.get('with_alphafold_approximate', 0)} with an approximate one."]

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
        pc = result.get("pdb_counts") or {}
        out.append(f"({result['evaluated']} of {len(rows)} chains evaluated; {pc.get('chains', len(rows))} chains in "
                   f"{pc.get('entries', '?')} entries ({_methods(pc.get('by_method'))}); ranked X-ray, EM, NMR, "
                   "then by PDBe coverage and resolution)")
    else:
        out.append("No PDB candidates.")

    models = result.get("alphafold_models") or []
    if models:
        out.append("")
        out.append(table(("AFDB_MODEL", "UNIPROT", "AA", "ID%", "COV%", "MATCH"),
                         [(m["model_id"], m["accession"], m.get("length", "-"), _pct(m["identity"]), _pct(m["coverage"]),
                           "identical" if m["exact"] else "approximate") for m in models]))

    sel = result.get("selected")
    out.append("Selected: " + (f"{sel['source']} {sel['id']} chain {sel['chain']}"
                               + (f" ({sel['method']})" if sel.get("method") else "")
                               + (" [approximate]" if sel.get("approximate") else "") if sel else "none"))
    if result.get("checks"):
        out.append(format_checks(result["checks"], "Structure checks"))

    return "\n".join(out)


def format_exons(detail, evaluation):

    status = {e["exon_id"]: e for e in (evaluation or {}).get("exons", [])}

    rows = []
    for exon in detail["exons"]:
        ev = status.get(exon["exon_id"])
        segments = ", ".join(f"{s['label_asym_id']}:{s['start']}-{s['end']}" for s in ev["segments"]) if ev else "-"
        rows.append((
            exon["exon_id"], exon["euid"].get("prevalence", "-"),
            f"{exon['protein_start']}-{exon['protein_end']}", exon["protein_length"],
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

    if evaluation and evaluation.get("approximate"):
        header.append("Approximate: the model differs from the isoform; exon status comes from a pairwise alignment.")

    footer = [format_checks(c, t) for c, t in ((detail.get("checks"), "Isoform checks"),
                                               ((evaluation or {}).get("checks"), "Structure evaluation checks")) if c]

    return "\n".join(header + [table(
        ("EXON", "PREV", "PROTEIN", "AA", "STATUS", "COV%", "ID%", "STRUCTURE (label_asym:seq)", "COLOUR"), rows)] + footer)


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
        p = d.get("prevalence") or {"total": 0, "other": 0, **{k: {"count": 0, "frequency": None} for k in "GAF"}}
        freq = lambda k: "-" if p[k]["frequency"] is None else f"{p[k]['frequency']:.3f}"
        rows.append((
            d["source"], d["id"], d["label"][:34], ",".join(f"{s}-{e}" for s, e in d["segments"]), d["length"],
            d["relation"], exons or "-",
            p["G"]["count"], p["A"]["count"], p["F"]["count"], p["total"],
            freq("G"), freq("A"), freq("F"),
            "-" if d.get("observed_percent") is None else f"{d['observed_percent']:g}"))

    if rows:
        out += ["", table(("TRACK", "DOMAIN", "NAME", "RESIDUES", "AA", "EXONS", "EXON(OVERLAP AA)",
                           "G", "A", "F", "TOTAL", "G_FREQ", "A_FREQ", "F_FREQ", "IN_STRUCT%"), rows),
                "Exon numbers are the EUID ordinals; * marks an exon only partly inside the domain.",
                "G / A / F = number of exons of the domain that are constitutive / alternate / facultative (EUID "
                "block II); TOTAL = number of exons with at least one residue in the domain; "
                "FREQ = count / TOTAL."]
    if result.get("checks"):
        out += ["", format_checks(result["checks"], "Domain checks")]
    return "\n".join(out)
