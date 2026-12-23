"""Consistency checks of every number ExonView3D reports.

Each function recomputes a reported number from the underlying data by a second route and compares.
The result is {"passed": n, "failed": m, "items": [{"check", "ok", "message"}]} and is attached to the
responses under "checks"; `exonview3d verify` prints and saves it. A failed check never hides a result:
it is shown next to it.
"""

from .ranking import chain_counts, method_rank, transcript_sort_key


class _Checks:

    def __init__(self):
        self.items = []

    def add(self, name, ok, message=""):
        self.items.append({"check": name, "ok": bool(ok), "message": message})

    def eq(self, name, reported, recomputed):
        self.add(name, reported == recomputed, f"reported {reported!r}, recomputed {recomputed!r}")

    def result(self):
        failed = sum(1 for i in self.items if not i["ok"])
        return {"passed": len(self.items) - failed, "failed": failed, "items": self.items}


def failures(checks):
    return [i for i in checks["items"] if not i["ok"]]


# ----------------------------------------------------------------------
# ENACTdb record
# ----------------------------------------------------------------------

def check_enact_export(export):

    c = _Checks()
    gene = export["gene"]

    c.eq("gene: transcripts listed", gene["transcripts"], len(export["transcripts"]))
    c.eq("gene: exon records listed", gene["exon_records"], len(export["exons"]))

    for t in export["transcripts"]:
        tid = t["transcript_id"]
        listed, counted, retention = (t["exon_prevalence_counts"], t["exon_prevalence_counted_from_regions"],
                                      t["intron_retention_regions"])

        c.eq(f"{tid}: exons listed (exonscount) = region entries", t["exon_count_listed"], len(t["regions"]))
        c.eq(f"{tid}: exon ids listed resolve to exon records",
             sum(1 for x in t["exon_ids_listed"] if x), len(t["exon_ids_listed"]))
        c.eq(f"{tid}: G count", listed.get("G"), counted.get("G"))
        c.eq(f"{tid}: F count", listed.get("F"), counted.get("F"))
        # ENACTdb counts an intron-retention entry (R:...) as an alternate (A) exon
        c.eq(f"{tid}: A count (+ intron-retention entries)", listed.get("A"), counted.get("A", 0) + retention)

        scopes, counted_scope = t["exon_scope_counts"], t["exon_scope_counted_from_regions"]
        for key in sorted(set(scopes) | set(counted_scope)):
            c.eq(f"{tid}: scope {key} count", scopes.get(key, 0), counted_scope.get(key, 0))

        protein = t["protein_length"]
        covered = sum((r["protein_end"] - r["protein_start"] + 1) for r in t["regions"] if r["has_amino_acids"])
        c.eq(f"{tid}: residues covered by exon regions = protein length", protein, covered)

    return c.result()


# ----------------------------------------------------------------------
# Isoform
# ----------------------------------------------------------------------

def check_isoform(transcript, exons, raw_tx):

    c = _Checks()
    tid = transcript["transcript_id"]
    length = transcript["protein_length"]

    c.eq(f"{tid}: sequence length = protein length", len(transcript["protein_sequence"]), length)
    c.eq(f"{tid}: sum of exon lengths = protein length", sum(e["protein_length"] for e in exons), length)

    ordered = sorted(exons, key=lambda e: e["protein_start"])
    contiguous = all(a["protein_end"] + 1 == b["protein_start"] for a, b in zip(ordered, ordered[1:]))
    c.add(f"{tid}: exons are contiguous, 1..{length}",
          contiguous and ordered and ordered[0]["protein_start"] == 1 and ordered[-1]["protein_end"] == length)
    c.add(f"{tid}: every exon sequence length = its coordinate span",
          all(len(e["sequence"]) == e["protein_end"] - e["protein_start"] + 1 for e in exons))
    c.add(f"{tid}: every exon has its own colour", len({e["colour"] for e in exons}) == len(exons))

    return c.result()


# ----------------------------------------------------------------------
# Structure evaluation
# ----------------------------------------------------------------------

def check_evaluation(transcript, summary, exon_results, runs):

    c = _Checks()
    length = transcript["protein_length"]
    n = len(transcript["exons"])

    counts = summary["counts"]
    c.eq("exon status counts add up to the number of exons", sum(counts.values()), n)
    c.eq("exons evaluated", len(exon_results), n)

    observed = sum(e["observed_residues"] for e in exon_results)
    c.eq("observed residues = sum over exons", summary["observed_residues"], observed)
    c.eq("observed residues = residues in the 3D segments",
         observed, sum(s["protein_end"] - s["protein_start"] + 1 for e in exon_results for s in e["segments"]))
    c.add("observed residues <= protein length", observed <= length)
    c.eq("coverage percent", summary["coverage_percent"], round(100.0 * observed / length, 2) if length else 0.0)

    bad = []
    for e in exon_results:
        ok = (0 <= e["identical_residues"] <= e["observed_residues"] <= e["length"]
              and (e["status"] == "missing") == (e["observed_residues"] == 0)
              and (e["status"] == "complete") == (e["observed_residues"] == e["length"] == e["identical_residues"]))
        if not ok:
            bad.append(e["exon_id"])
    c.add("each exon: identical <= observed <= length, status matches the counts", not bad, ", ".join(bad))

    c.add("runs lie inside the protein and keep their length",
          all(1 <= r["protein_start"] <= r["protein_end"] <= length
              and r["label_end"] - r["label_start"] == r["protein_end"] - r["protein_start"] for r in runs))

    return c.result()


# ----------------------------------------------------------------------
# Structures table
# ----------------------------------------------------------------------

def check_structures(result):

    c = _Checks()
    rows = result["pdb"]
    keys = [(r["pdb_id"], r["chain_id"]) for r in rows]

    c.eq("PDB rows are distinct (entry, chain) pairs", len(keys), len(set(keys)))
    counts = chain_counts(rows)
    c.eq("chains counted", result["pdb_counts"]["chains"], counts["chains"])
    c.eq("entries counted", result["pdb_counts"]["entries"], counts["entries"])
    c.eq("chains by method add up", sum(result["pdb_counts"]["by_method"].values()), counts["chains"])
    c.add("candidates ordered X-ray, then electron microscopy, then NMR",
          all(method_rank(a.get("method")) <= method_rank(b.get("method")) for a, b in zip(rows, rows[1:])))
    c.add("evaluated <= listed", result["evaluated"] <= len(rows) or not rows)

    sel = result.get("selected")
    if sel and sel["source"] == "pdb":
        chosen = next((r for r in rows if r["pdb_id"] == sel["id"] and r["chain_id"] == sel["chain"]), None)
        c.add("selected PDB chain is in the table", chosen is not None)
        usable = [r for r in rows if r.get("status") == "ok"]
        if chosen and usable:
            c.add("selected chain has the best method among the usable ones",
                  method_rank(chosen.get("method")) == min(method_rank(r.get("method")) for r in usable))

    return c.result()


# ----------------------------------------------------------------------
# Gene mapping
# ----------------------------------------------------------------------

def check_mapping(isoforms, summary, state=None):

    c = _Checks()
    ids = [r["transcript_id"] for r in isoforms]

    c.add("isoforms ordered NP_ before XP_",
          ids == sorted(ids, key=transcript_sort_key))
    c.eq("isoforms counted", summary["isoforms"], len(isoforms))
    c.eq("step 1 passes counted", summary["uniprot_perfect"], sum(r["step1"]["status"] == "pass" for r in isoforms))
    c.eq("step 2 available counted", summary["with_pdb"], sum(r["step2"]["status"] == "available" for r in isoforms))
    c.eq("step 3 exact counted", summary["with_alphafold"], sum(r["step3"]["status"] == "available" for r in isoforms))

    if state is not None:
        for r in isoforms:
            rows = state.pdb_candidates.get(r["transcript_id"])
            if rows and r["step2"]["status"] == "available":
                c.eq(f"{r['transcript_id']}: chains in step 2", r["step2"]["count"], chain_counts(rows)["chains"])
                c.eq(f"{r['transcript_id']}: entries in step 2", r["step2"]["entries"], chain_counts(rows)["entries"])

    return c.result()


# ----------------------------------------------------------------------
# Domains
# ----------------------------------------------------------------------

def check_domains(domain_rows, transcript):

    c = _Checks()
    n_exons = len(transcript["exons"])
    bad_sum, bad_prev, bad_freq = [], [], []

    for d in domain_rows:
        name = f"{d['source']} {d['label']}"
        if sum(p["overlap"] for p in d["exons"]) != d["length"]:
            bad_sum.append(name)
        prev = d["prevalence"]
        if prev["total"] != len(d["exons"]) or prev["total"] != sum(prev[k]["count"] for k in "GAF") + prev["other"]:
            bad_prev.append(name)
        for k in "GAF":
            f = prev[k]["frequency"]
            if prev["total"] and (f is None or abs(f - prev[k]["count"] / prev["total"]) > 5e-5):
                bad_freq.append(name)

    c.add("domain length = residues contributed by its exons", not bad_sum, ", ".join(bad_sum))
    c.add("domain G + A + F (+ other) = number of exons in the domain", not bad_prev, ", ".join(bad_prev))
    c.add("domain G/A/F frequency = count / number of exons", not bad_freq, ", ".join(bad_freq))
    c.add("no domain has more exons than the isoform", all(len(d["exons"]) <= n_exons for d in domain_rows))

    return c.result()
