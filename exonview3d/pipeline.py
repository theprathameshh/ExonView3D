"""Stepwise mapping pipeline (v0.3).

    gene (symbol or NCBI Gene ID)
      -> ENACTdb: isoforms (RefSeq), exons, annotation
      -> step 1  RefSeq isoform -> UniProt isoform   (pairwise alignment; also records
                 the RefSeq link UniProt declares itself)
      -> step 2  UniProt isoform -> PDB entries      (PDBe/SIFTS, no alignment)
      -> step 3  AlphaFold DB check                  (isoforms that failed step 1 or have no PDB entry)

Exons are classified against a structure only when step 1 gives 100 % identity and
100 % coverage, or when the AlphaFold model is a perfect match.
"""

import re
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .alphafold_client import AlphaFoldClient
from .colours import gene_exon_colours
from ._http import HttpClient
from .config import default_data_dir
from .datastore import DataStore
from .domains import DomainService, DomainSources, exon_domain_relations
from .sifts import SiftsStore
from .enact_client import EnactClient, GeneResolver, validate_gene_id
from .errors import (
    DataError, ExonViewError, InvalidInput, StructureUnavailable, TranscriptNotFound,
)
from .euid import (
    decode_euid, parse_counts, parse_domains, parse_secondary_structure,
)
from .exon_parser import parse_gene
from .mapping import (
    alignment_position_map, align_stats, classify_exons, global_alignment_pairs, identity_position_map,
    runs_from_positions,
)
from .organisms import DEFAULT_ORGANISM, ORGANISMS
from .pdb_structure import PdbStructureStore
from .pdbe_client import PdbeClient
from .ranking import (
    chain_counts, dedupe_chains, method_class, method_rank, pdb_candidate_key, rank_pdb_candidates,
)
from .uniprot_client import UniProtClient
from . import verify
from .enact_export import build_export

MAX_UNIPROT_ENTRIES = 6
MAX_CACHED_GENES = 16


def _split_name(name):
    symbol, _, description = str(name).partition(" ")
    return symbol, description.strip()


def _round(value):
    return None if value is None else round(float(value), 2)


class _GeneState:

    def __init__(self, gene_id, raw, parsed):
        self.gene_id = gene_id
        self.raw = raw
        self.parsed = parsed
        self.mapping = None
        self.pdb_candidates = {}      # transcript id -> [PDBe best_structures entries]
        self.pdb_accession = {}       # transcript id -> UniProt accession used for PDBe
        self.af = {}                  # transcript id -> exact AlphaFold model (identity 100 %, coverage 100 %)
        self.af_models = {}           # transcript id -> every AlphaFold model found, best first
        self.exon_colours = None      # exon id -> colour, one per exon of the gene
        self.evaluations = {}         # (tid, source, id, chain) -> evaluation
        self.alignments = {}          # (tid, pdb id, chain) -> fixed SIFTS alignment
        self.domain_cache = {}        # (tid, source, id, chain) -> domain tracks
        self.pool = []                # UniProt entries (with isoform sequences) used in step 1
        self.lock = threading.RLock()

    def transcript(self, transcript_id):
        for item in self.parsed["transcripts"]:
            if item["transcript_id"] == transcript_id:
                return item
        return None

    def raw_transcript(self, transcript_id):
        for item in self.raw["trans"]:
            if item["tId"] == transcript_id:
                return item
        return None


class MappingService:

    def __init__(self, data_dir=None, ca_bundle=None, timeout=30, session=None,
                 pdb_eval=3, echo=None, refresh=False, offline=False, cache_dir=None):

        self.data_dir = Path(data_dir or cache_dir) if (data_dir or cache_dir) else default_data_dir()
        self.cache_dir = self.data_dir                        # name used by version 0.3
        self.pdb_eval = max(0, int(pdb_eval))
        self.echo = echo

        self.store = DataStore(self.data_dir, refresh=refresh, offline=offline)
        self.store.prepare()

        kw = {"ca_bundle": ca_bundle, "timeout": timeout, "session": session, "store": self.store}

        self.enact = EnactClient(**kw)
        self.resolver = GeneResolver(**kw)
        self.uniprot = UniProtClient(**kw)
        self.pdbe = PdbeClient(**kw)
        self.alphafold = AlphaFoldClient(self.store.subdir("structures", "alphafold"), ca_bundle=ca_bundle,
                                         timeout=max(timeout, 60), session=session, store=self.store)
        self.pdb_store = PdbStructureStore(self.store.subdir("structures", "pdb"), ca_bundle=ca_bundle,
                                           timeout=max(timeout, 60), session=session)

        xml_http = HttpClient("SIFTS", ca_bundle=ca_bundle, timeout=max(timeout, 60), session=session,
                              accept="*/*", store=self.store)
        self.sifts = SiftsStore(self.store, xml_http, self.pdbe, self.pdb_store,
                                uniprot=self.uniprot, refresh=refresh)

        self.domain_service = DomainService(DomainSources(
            HttpClient("TED", ca_bundle=ca_bundle, timeout=timeout, session=session, store=self.store),
            HttpClient("ECOD", ca_bundle=ca_bundle, timeout=timeout, session=session, store=self.store),
            self.pdbe))

        self._lock = threading.RLock()
        self._genes = OrderedDict()
        self._predictions = {}
        self._af_models = {}

    # ------------------------------------------------------------------
    # Entry points
    # ------------------------------------------------------------------

    def resolve(self, query, organism=DEFAULT_ORGANISM):
        return self.resolver.resolve(query, organism)

    def _state(self, gene_id):

        gene_id = validate_gene_id(gene_id)

        with self._lock:

            if gene_id in self._genes:
                self._genes.move_to_end(gene_id)
                return self._genes[gene_id]

            raw = self.enact.get_gene(gene_id)

            try:
                parsed = parse_gene(raw, strict=False)
            except (ValueError, KeyError, TypeError) as error:
                raise DataError(
                    f"The ENACTdb record for gene {gene_id} could not be interpreted: {error}"
                ) from error

            state = _GeneState(gene_id, raw, parsed)
            self._genes[gene_id] = state

            while len(self._genes) > MAX_CACHED_GENES:
                self._genes.popitem(last=False)

            return state

    # ------------------------------------------------------------------
    # Gene level: steps 1-3 for every isoform
    # ------------------------------------------------------------------

    def gene_mapping(self, query, organism=DEFAULT_ORGANISM):
        """Resolve the gene, then map every RefSeq isoform stepwise."""

        resolved = self.resolve(query, organism)
        state = self._state(resolved["gene_id"])

        with state.lock:
            if state.mapping is None:
                state.mapping = self._build_mapping(state, organism)
                if self.echo:
                    from .report import format_gene_mapping
                    self.echo(format_gene_mapping(state.mapping))

        return {**state.mapping, "resolved": resolved}

    def _build_mapping(self, state, organism):

        raw = state.raw
        symbol, description = _split_name(raw.get("name", ""))
        taxid = raw.get("txid") or ORGANISMS.get(organism) or 9606

        gene = {
            "gene_id": raw.get("entrezid"), "symbol": symbol,
            "description": description, "organism": raw.get("organism"), "taxid": taxid,
        }

        pool, pool_error = self._uniprot_pool(state, taxid)
        state.pool = pool

        isoforms = []

        for transcript in state.parsed["transcripts"]:
            record = {
                "transcript_id": transcript["transcript_id"],
                "protein_length": transcript["protein_length"],
                "number_of_exons": len(transcript["exons"]),
                "enact_uniprot_id": transcript.get("uniprot_id"),
            }
            record["step1"] = self._step1(transcript, pool, pool_error)
            isoforms.append(record)

        # Step 2 (PDBe) for isoforms that passed step 1: one lookup per distinct accession
        accessions = {}
        for record in isoforms:
            best = record["step1"].get("best")
            if record["step1"]["status"] == "pass" and best:
                accessions.setdefault(best["accession"], None)

        with ThreadPoolExecutor(max_workers=6) as executor:
            futures = {a: executor.submit(self._pdbe_candidates, a) for a in accessions}
            for accession, future in futures.items():
                accessions[accession] = future.result()

        for record in isoforms:
            tid = record["transcript_id"]
            best = record["step1"].get("best")
            if record["step1"]["status"] != "pass" or not best:
                record["step2"] = {
                    "status": "skipped",
                    "message": "Step 1 did not reach 100% identity and 100% coverage.",
                }
                continue
            queried, candidates, error = accessions[best["accession"]]
            candidates = rank_pdb_candidates(dedupe_chains(candidates))
            state.pdb_candidates[tid] = candidates
            state.pdb_accession[tid] = best["accession"]
            if error:
                record["step2"] = {"status": "error", "message": error, "accession": best["accession"]}
            elif not candidates:
                record["step2"] = {
                    "status": "none", "accession": best["accession"], "queried": queried,
                    "count": 0, "message": f"PDBe lists no PDB entry for {best['accession']}.",
                }
            else:
                top = self._ranked(candidates)[0]
                counts = chain_counts(candidates)
                record["step2"] = {
                    "status": "available", "accession": best["accession"], "queried": queried,
                    "count": counts["chains"],              # distinct (PDB entry, chain) pairs
                    "entries": counts["entries"], "by_method": counts["by_method"],
                    "best": {k: top.get(k) for k in ("pdb_id", "chain_id", "coverage", "resolution", "method")},
                    "message": (f"{counts['chains']} PDB chain(s) in {counts['entries']} entr"
                                f"{'y' if counts['entries'] == 1 else 'ies'} from PDBe"
                                + ("" if queried == best["accession"]
                                   else f" (queried as {queried}; isoform assignment is verified per entry)")),
                }

        # Step 3 (AlphaFold DB) for every isoform: a model can be compared with, or replace, a PDB entry
        for record in isoforms:
            record["step3"] = self._step3(state, state.transcript(record["transcript_id"]), record, pool)
            record["structure"] = self._default_source(record)

        summary = {
            "isoforms": len(isoforms),
            "uniprot_perfect": sum(r["step1"]["status"] == "pass" for r in isoforms),
            "with_pdb": sum(r["step2"]["status"] == "available" for r in isoforms),
            "with_alphafold": sum(r["step3"]["status"] == "available" for r in isoforms),
            "with_alphafold_approximate": sum(r["step3"]["status"] == "approximate" for r in isoforms),
        }

        skipped = [
            {"transcript_id": s["transcript_id"], "message": s["error"]}
            for s in state.parsed.get("skipped_transcripts", [])
        ]

        return {
            "gene": gene,
            "uniprot_entries": [
                {"accession": e["accession"], "reviewed": e["reviewed"],
                 "isoforms": [i["accession"] for i in e["isoforms"]]}
                for e in pool
            ],
            "uniprot_error": pool_error,
            "isoforms": isoforms,
            "skipped_transcripts": skipped,
            "summary": summary,
            "checks": verify.check_mapping(isoforms, summary, state),
        }

    # -- step 1 --------------------------------------------------------

    def _uniprot_pool(self, state, taxid):
        """UniProt entries (with isoform sequences and RefSeq cross-references) for the gene."""

        accessions, error = [], None

        try:
            for entry in self.uniprot.gene_entries(state.gene_id, taxid):
                accessions.append((entry["accession"], entry["reviewed"]))
        except ExonViewError as exc:
            error = exc.message

        for transcript in state.parsed["transcripts"]:
            accession = transcript.get("uniprot_id")
            if UniProtClient.is_valid_accession(accession):
                base = UniProtClient.base_accession(accession)
                if base not in [a for a, _ in accessions]:
                    accessions.append((base, None))

        accessions.sort(key=lambda item: (item[1] is not True, item[0]))
        accessions = accessions[:MAX_UNIPROT_ENTRIES]

        def load(item):
            accession, reviewed = item
            try:
                isoforms = self.uniprot.entry_sequences(accession)
                xrefs = self.uniprot.entry_xrefs(accession)
                return {"accession": accession, "reviewed": reviewed, "isoforms": isoforms,
                        "xrefs": xrefs, "error": None}
            except ExonViewError as exc:
                return {"accession": accession, "reviewed": reviewed, "isoforms": [],
                        "xrefs": {"refseq": {}, "pdb": []}, "error": exc.message}

        with ThreadPoolExecutor(max_workers=4) as executor:
            pool = list(executor.map(load, accessions))

        errors = [p["error"] for p in pool if p["error"]]
        if errors and not error:
            error = errors[0]

        return pool, error

    def _step1(self, transcript, pool, pool_error):

        query = transcript["protein_sequence"]
        refseq = transcript["transcript_id"].split(".")[0]

        declared = None
        for entry in pool:
            for item in entry["xrefs"]["refseq"].get(refseq, []):
                declared = {**item, "entry": entry["accession"]}
                break
            if declared:
                break

        candidates = []
        for entry in pool:
            for iso in entry["isoforms"]:
                stats = align_stats(query, iso["sequence"])
                candidates.append({
                    "accession": iso["accession"], "entry": entry["accession"],
                    "reviewed": bool(iso.get("reviewed", entry["reviewed"])),
                    "description": iso.get("description"),
                    "length": len(iso["sequence"]),
                    "identity": _round(stats["identity"]), "coverage": _round(stats["coverage"]),
                    "exact": stats["exact"],
                })

        def rank(c):
            declared_hit = bool(declared and UniProtClient.same_isoform(
                declared["uniprot_isoform"], c["accession"]))
            canonical = "-" not in c["accession"]
            return (c["exact"], c["coverage"], c["identity"], declared_hit, c["reviewed"], canonical)

        candidates.sort(key=rank, reverse=True)
        best = candidates[0] if candidates else None

        if not best:
            return {
                "status": "error" if pool_error else "no_uniprot",
                "declared": declared, "declared_matches": None, "best": None, "next": None,
                "message": pool_error or "UniProt lists no entry for this gene.",
            }

        perfect = best["identity"] == 100.0 and best["coverage"] == 100.0

        return {
            "status": "pass" if perfect else "fail",
            "declared": declared,
            "declared_matches": (
                None if not declared
                else UniProtClient.same_isoform(declared["uniprot_isoform"], best["accession"])
            ),
            "best": best,
            "next": None if perfect or len(candidates) < 2 else candidates[1],
            "message": (
                f"Identical to UniProt {best['accession']}." if perfect
                else f"Best UniProt match {best['accession']}: identity {best['identity']}%, "
                     f"coverage {best['coverage']}%."
            ),
        }

    # -- step 2 --------------------------------------------------------

    def _pdbe_candidates(self, accession):
        """Returns (queried_accession, candidates, error)."""

        try:
            entries = self.pdbe.best_structures(accession)
            queried = accession
            base = UniProtClient.base_accession(accession)
            if not entries and base != accession:
                entries, queried = self.pdbe.best_structures(base), base
            return queried, entries, None
        except ExonViewError as exc:
            return accession, [], exc.message

    @staticmethod
    def _ranked(candidates):
        """X-ray diffraction first, then electron microscopy, then NMR; inside a method by PDBe coverage, then resolution."""
        return rank_pdb_candidates(candidates)

    # -- step 3 --------------------------------------------------------

    def _predictions_for(self, accession):

        base = AlphaFoldClient.base_accession(accession)

        with self._lock:
            if base not in self._predictions:
                self._predictions[base] = self.alphafold.get_predictions(base)
            return self._predictions[base]

    def _step3(self, state, transcript, record, pool):
        """AlphaFold DB models of the isoform: every model is listed with its identity and coverage.

        status  available    a model identical to the isoform (identity 100 %, coverage 100 %)
                approximate  the closest model differs; exon colouring then uses a pairwise alignment
        """

        query = transcript["protein_sequence"]

        accessions = []
        best = record["step1"].get("best")
        for candidate in (best["accession"] if best else None, record.get("enact_uniprot_id")):
            if UniProtClient.is_valid_accession(candidate):
                accessions.append(UniProtClient.base_accession(candidate))
        accessions += [e["accession"] for e in pool]
        accessions = list(dict.fromkeys(accessions))[:3]

        if not accessions:
            return {"status": "none", "message": "No UniProt accession to query AlphaFold DB."}

        models, error = [], None

        for accession in accessions:
            try:
                for prediction in self._predictions_for(accession):
                    stats = align_stats(query, prediction.get("sequence") or "")
                    models.append({
                        "model_id": prediction.get("modelEntityId"),
                        "accession": prediction.get("uniprotAccession"),
                        "version": prediction.get("latestVersion"),
                        "length": len(prediction.get("sequence") or ""),
                        "identity": _round(stats["identity"]), "coverage": _round(stats["coverage"]),
                        "aligned": stats["aligned"], "identical": stats["identical"],
                        "exact": stats["exact"], "prediction": prediction,
                    })
            except ExonViewError as exc:
                error = exc.message

        # the same model can be returned for two accessions
        unique = {}
        for model in models:
            unique.setdefault(model["model_id"], model)
        models = list(unique.values())

        if not models:
            return {
                "status": "error" if error else "none",
                "message": error or "AlphaFold DB has no prediction for " + ", ".join(accessions) + ".",
            }

        models.sort(key=lambda m: (m["exact"], m["coverage"], m["identity"], -(m["length"] or 0)), reverse=True)
        top = models[0]

        for model in models:
            self._af_models[model["model_id"]] = model["prediction"]

        state.af_models[record["transcript_id"]] = models

        shown = {k: v for k, v in top.items() if k != "prediction"}
        perfect = top["identity"] == 100.0 and top["coverage"] == 100.0

        if perfect:
            state.af[record["transcript_id"]] = top

        return {
            "status": "available" if perfect else "approximate",
            "best": shown,
            "message": (
                f"AlphaFold model {top['model_id']} matches exactly." if perfect
                else f"Closest AlphaFold model {top['model_id']}: identity {top['identity']}%, "
                     f"coverage {top['coverage']}%. Exons are coloured through a pairwise alignment (approximate)."
            ),
        }

    @staticmethod
    def _default_source(record):

        if record["step2"]["status"] == "available":
            return {"source": "pdb", "message": "PDB structure (X-ray first, chosen after evaluating candidates)."}
        if record["step3"]["status"] == "available":
            return {"source": "alphafold", "message": "AlphaFold DB model (fallback)."}
        if record["step3"]["status"] == "approximate":
            return {"source": "alphafold", "approximate": True,
                    "message": "Closest AlphaFold DB model (not identical to the isoform; coloured through an alignment)."}
        return {"source": None, "message": "No structure for this isoform."}

    # ------------------------------------------------------------------
    # Isoform level
    # ------------------------------------------------------------------

    def _isoform_record(self, state, transcript_id):

        transcript_id = str(transcript_id).strip()
        transcript = state.transcript(transcript_id)

        if transcript is None:
            for stub in state.parsed.get("skipped_transcripts", []):
                if stub["transcript_id"] == transcript_id:
                    raise DataError(
                        f"The exon annotation for {transcript_id} could not be interpreted: {stub['error']}")
            raise TranscriptNotFound(
                f"Transcript {transcript_id} is not part of gene {state.gene_id}.",
                hint="Choose one of the transcripts listed for this gene.")

        return transcript

    def isoform_detail(self, gene_id, transcript_id):
        """Everything ENACTdb provides about an isoform and its exons."""

        state = self._state(gene_id)
        transcript = self._isoform_record(state, transcript_id)
        raw_tx = state.raw_transcript(transcript_id)
        raw = state.raw

        symbol, description = _split_name(raw.get("name", ""))
        domain_codes = {d["code"]: d for d in raw.get("domainCod", [])}
        exon_raw = {e["exId"]: e for e in raw["exonsGenes"]}
        with state.lock:
            if state.exon_colours is None:
                state.exon_colours = gene_exon_colours(exon_raw)
        colours = state.exon_colours
        internal = str(raw_tx["id"])

        def for_tx(items, key):
            for item in items or []:
                if str(item.get("list_trans_fk")) == internal:
                    return item.get(key) or ""
            return ""

        exons = []

        for index, exon in enumerate(transcript["exons"]):

            record = exon_raw.get(exon["exon_id"], {})
            dom = for_tx(record.get("exonsDom"), "domseq")
            dis = for_tx(record.get("exonsDis"), "disseq")
            ssq = for_tx(record.get("exonsSS"), "ssseq")
            n = max(len(exon["sequence"]), 1)

            exons.append({
                "index": index,
                "exon_id": exon["exon_id"],
                "euid": decode_euid(exon["exon_id"]),
                "colour": colours[exon["exon_id"]],
                "protein_start": exon["start"], "protein_end": exon["end"],
                "protein_length": exon["length"], "sequence": exon["sequence"],
                "region_flag": exon["flag"], "coordinate_fields": exon["coordinate_fields"],
                "genomic": exon["genomic_coordinates"],
                "weighted_inclusion_frequency": record.get("wef"),
                "is_parent": record.get("parent"),
                "splice_site_type_code": record.get("sstype"),
                "enact_exon_record_id": record.get("id"),
                "domain_sequence": dom, "disorder_sequence": dis, "secondary_structure_sequence": ssq,
                "domains": sorted({domain_codes[c]["dId"] for c in set(dom) if c in domain_codes}),
                "domain_percent": round(100.0 * sum(c != "-" for c in dom) / n, 1) if dom else None,
                "disorder_percent": round(100.0 * dis.count("D") / n, 1) if dis else None,
                "helix_percent": round(100.0 * ssq.count("H") / n, 1) if ssq else None,
                "strand_percent": round(100.0 * ssq.count("E") / n, 1) if ssq else None,
            })

        return {
            "gene": {"gene_id": raw.get("entrezid"), "symbol": symbol, "description": description,
                     "organism": raw.get("organism"), "taxid": raw.get("txid"),
                     "enact_gene_id": raw.get("id")},
            "transcript": {
                "transcript_id": transcript_id,
                "enact_transcript_id": raw_tx.get("id"),
                "protein_length": transcript["protein_length"],
                "number_of_exons": len(transcript["exons"]),
                "enact_uniprot_id": transcript.get("uniprot_id"),
                "has_pi": raw_tx.get("pi"),
                "structured_percent_disordered": raw_tx.get("structured_count_disp"),
                "structured_percent_secondary": raw_tx.get("structured_count_ssp"),
                "unique_domains": raw_tx.get("unique_domC"),
                "total_domains": raw_tx.get("total_domC"),
                "exon_scopes": parse_counts(raw_tx.get("exonscountUTMRD")),
                "exon_prevalence": parse_counts(raw_tx.get("exonscountAG")),
                "domains": parse_domains(raw_tx.get("domains")),
                "secondary_structure": parse_secondary_structure(raw_tx.get("secondaryStructure")),
            },
            "protein": {"length": transcript["protein_length"], "sequence": transcript["protein_sequence"]},
            "exons": exons,
            "checks": verify.check_isoform(transcript, exons, raw_tx),
        }

    # ------------------------------------------------------------------
    # Structures for an isoform
    # ------------------------------------------------------------------

    def structures(self, gene_id, transcript_id, evaluate=None, best_only=True):
        """PDB candidates (evaluated against the isoform) and the AlphaFold DB models.

        Candidates are ordered X-ray diffraction, electron microscopy, NMR; inside a method by PDBe
        coverage and resolution. The structure that is selected follows the same order, so an X-ray
        structure is preferred whenever one can be used.
        """

        state = self._state(gene_id)
        self.gene_mapping(state.gene_id)       # ensures steps 1-3 exist
        self._isoform_record(state, transcript_id)

        tid = transcript_id
        candidates = self._ranked(state.pdb_candidates.get(tid, []))
        limit = len(candidates) if evaluate == "all" else (
            self.pdb_eval if evaluate is None else int(evaluate))

        def run(batch):
            with ThreadPoolExecutor(max_workers=4) as executor:
                return list(executor.map(
                    lambda c: self.evaluate(state.gene_id, tid, "pdb", c["pdb_id"], c["chain_id"], brief=True),
                    batch))

        # PDBe lists one row per chain; evaluating the first chains is enough to choose. If none of the first
        # batch can be used (for example SIFTS maps them to another UniProt entry) the next batch is evaluated.
        todo = candidates[:limit]
        evaluations = run(todo)

        if evaluate is None:
            while (not any(e.get("status") == "ok" for e in evaluations)
                   and len(todo) < min(len(candidates), 4 * max(self.pdb_eval, 1))):
                batch = candidates[len(todo):len(todo) + max(self.pdb_eval, 1)]
                evaluations += run(batch)
                todo += batch

        by_key = {(c["pdb_id"], c["chain_id"]): e for c, e in zip(todo, evaluations)}

        rows = []
        for candidate in candidates:
            evaluation = by_key.get((candidate["pdb_id"], candidate["chain_id"]))
            row = {**candidate, "method_class": method_class(candidate.get("method")),
                   "method_rank": method_rank(candidate.get("method")), "evaluated": evaluation is not None}
            if evaluation:
                row.update({k: evaluation.get(k) for k in (
                    "status", "message", "coverage_percent", "identity_percent",
                    "observed_residues", "counts", "pdbe_accession")})
            rows.append(row)

        usable = [e for e in evaluations if e.get("status") == "ok"]
        selected = None

        if usable:
            best = max(usable, key=lambda e: (-method_rank(e.get("method")), e["coverage_percent"],
                                              e["identity_percent"] or 0.0, -(e.get("resolution") or 99.0)))
            selected = {"source": "pdb", "id": best["id"], "chain": best["chain"], "method": best.get("method")}

        models = [{k: v for k, v in m.items() if k != "prediction"} for m in state.af_models.get(tid, [])[:8]]
        af = state.af.get(tid)
        af_info = {k: v for k, v in af.items() if k != "prediction"} if af else None

        if selected is None and models:
            top = models[0]
            selected = {"source": "alphafold", "id": top["model_id"], "chain": "A", "approximate": not top["exact"]}

        counts = chain_counts(candidates)

        result = {"transcript_id": tid, "pdb": rows, "alphafold": af_info, "alphafold_models": models,
                  "evaluated": len(todo), "selected": selected,
                  "pdb_counts": counts}

        result["checks"] = verify.check_structures(result)

        if best_only:
            # only the best mapped structure is returned: the selected PDB chain and the best AlphaFold model
            keep = [r for r in result["pdb"] if selected and selected["source"] == "pdb"
                    and r["pdb_id"] == selected["id"] and r["chain_id"] == selected["chain"]]
            result["pdb"] = keep
            result["alphafold_models"] = result["alphafold_models"][:1]
            result["best_only"] = True

        if self.echo:
            from .report import format_structures
            self.echo(format_structures(result))

        return result

    def evaluate(self, gene_id, transcript_id, source, structure_id, chain=None, brief=False):
        """Classify every exon of an isoform against one structure."""

        state = self._state(gene_id)
        transcript = self._isoform_record(state, transcript_id)
        self.gene_mapping(state.gene_id)

        key = (transcript_id, source, str(structure_id).upper(), chain)

        with state.lock:
            cached = state.evaluations.get(key)

        if cached is None:
            try:
                if source == "pdb":
                    cached = self._evaluate_pdb(state, transcript, structure_id, chain)
                elif source == "alphafold":
                    cached = self._evaluate_af(state, transcript, structure_id)
                else:
                    raise InvalidInput(f"Unknown structure source '{source}'.")
            except ExonViewError as exc:
                cached = {"status": "error", "message": exc.message, "source": source,
                          "id": str(structure_id).upper(), "chain": chain}
            with state.lock:
                state.evaluations[key] = cached

        if brief:
            return {k: v for k, v in cached.items() if k not in ("exons", "url", "runs")}

        return cached

    def _evaluate_pdb(self, state, transcript, pdb_id, chain):

        tid = transcript["transcript_id"]
        pdb_id = str(pdb_id).upper()
        accession = state.pdb_accession.get(tid)

        base = {"source": "pdb", "id": pdb_id, "chain": chain, "accession": accession}

        if not accession:
            return {**base, "status": "not_eligible",
                    "message": "Step 1 did not give a perfect UniProt match for this isoform."}

        candidate = next((c for c in state.pdb_candidates.get(tid, [])
                          if c["pdb_id"] == pdb_id and (chain is None or c.get("chain_id") == chain)), None) or {}
        base["resolution"] = candidate.get("resolution")
        base["method"] = candidate.get("method")
        base["method_class"] = method_class(candidate.get("method"))

        # The residue alignment is taken from SIFTS and fixed in the data directory
        alignment = self.sifts.get(pdb_id, accession, chain, transcript["protein_sequence"])

        if not alignment.rows:
            try:
                mapped = ", ".join(self.pdbe.uniprot_segments(pdb_id)) or "no UniProt entry"
            except ExonViewError:
                mapped = "another UniProt entry"
            return {**base, "status": "accession_mismatch",
                    "message": f"SIFTS maps {pdb_id} chain {chain} to {mapped}, not to {accession}."}

        state.alignments[(tid, pdb_id, chain)] = alignment

        positions = {
            p: {"asym": r["struct_asym_id"], "auth_asym": r["chain_auth"], "label_seq": r["label_seq_id"],
                "observed": r["observed"], "aa": r["pdb_residue"]}
            for p, r in alignment.positions(transcript["protein_length"]).items()
        }

        exons, summary = classify_exons(transcript["exons"], transcript["protein_sequence"], positions)

        return {
            **base, "status": "ok", "pdbe_accession": alignment.rows[0]["unp_accession"], "message": "",
            "chain_label_asym": sorted({p["asym"] for p in positions.values()}),
            "coverage_percent": summary["coverage_percent"],
            "identity_percent": summary["identity_percent"],
            "observed_residues": summary["observed_residues"],
            "counts": summary["counts"], "exons": exons,
            "runs": alignment.runs(),
            "checks": verify.check_evaluation(transcript, summary, exons, alignment.runs()),
            "alignment": {k: alignment.meta.get(k) for k in (
                "source", "sifts_release", "built", "rows", "observed", "identical", "tsv_sha256")}
                | {"file": str(alignment.path) if alignment.path else None},
            "url": f"/api/v3/structure/pdb/{pdb_id}.cif",
        }

    def _evaluate_af(self, state, transcript, model_id):
        """Exon status on an AlphaFold DB model.

        Identical model: residue n of the isoform is residue n of the model. Any other model of the gene:
        the isoform is aligned to the model's sequence (pairwise, global); aligned residues are observed,
        the others are not, and substitutions make an exon partial. The result is marked approximate.
        """

        tid = transcript["transcript_id"]
        models = state.af_models.get(tid, [])
        model = next((m for m in models if m["model_id"] == model_id), None)

        base = {"source": "alphafold", "id": model_id, "chain": "A"}

        if model is None:
            return {**base, "status": "not_eligible",
                    "message": "AlphaFold DB lists no model with this identifier for this isoform."}

        sequence = transcript["protein_sequence"]
        exact = bool(model["exact"]) and model["identity"] == 100.0 and model["coverage"] == 100.0

        if exact:
            positions = identity_position_map(sequence)
        else:
            positions = alignment_position_map(sequence, model["prediction"].get("sequence") or "")

        exons, summary = classify_exons(transcript["exons"], sequence, positions)
        runs = runs_from_positions(positions)

        return {
            **base, "status": "ok", "message": "" if exact else (
                f"Not identical to this isoform (identity {model['identity']} %, coverage {model['coverage']} %): "
                "exons are coloured through a pairwise alignment."),
            "accession": model["accession"], "approximate": not exact,
            "model_identity": model["identity"], "model_coverage": model["coverage"],
            "model_length": model["length"],
            "coverage_percent": summary["coverage_percent"],
            "identity_percent": summary["identity_percent"],
            "observed_residues": summary["observed_residues"],
            "counts": summary["counts"], "exons": exons, "runs": runs,
            "url": f"/api/v3/structure/af/{model_id}.cif",
            "checks": verify.check_evaluation(transcript, summary, exons, runs),
        }

    # ------------------------------------------------------------------
    # Domains
    # ------------------------------------------------------------------

    def domains(self, gene_id, transcript_id, source="pdb", structure_id=None, chain=None):
        """ECOD, TED and Pfam tracks of an isoform and the exon-domain relations."""

        state = self._state(gene_id)
        transcript = self._isoform_record(state, transcript_id)
        mapping = self.gene_mapping(state.gene_id)
        row = next(r for r in mapping["isoforms"] if r["transcript_id"] == transcript_id)

        key = (transcript_id, source, str(structure_id or "").upper(), chain)
        with state.lock:
            if key in state.domain_cache:
                return state.domain_cache[key]

        best = row["step1"].get("best")
        passed = row["step1"]["status"] == "pass" and best
        accession = best["accession"] if best else None
        approximate = None if passed else (
            f"closest UniProt isoform {best['accession']}, identity {best['identity']} %, "
            f"coverage {best['coverage']} %" if best else None)

        alignment, pdb_id, structure = None, None, None
        if passed and source == "pdb" and structure_id:
            evaluation = self.evaluate(state.gene_id, transcript_id, "pdb", structure_id, chain, brief=True)
            if evaluation.get("status") == "ok":
                alignment = state.alignments.get((transcript_id, str(structure_id).upper(), chain))
                pdb_id = str(structure_id).upper()
                structure = {"source": "pdb", "id": pdb_id, "chain": chain}
        elif passed and source == "alphafold" and structure_id:
            structure = {"source": "alphafold", "id": structure_id, "chain": "A"}

        canonical = None
        if accession:
            base = UniProtClient.base_accession(accession)
            for entry in state.pool:
                for record in entry["isoforms"]:
                    if record["accession"] == base:
                        canonical = record["sequence"]

        enact_domains = self.isoform_detail(state.gene_id, transcript_id)["transcript"]["domains"]

        tracks = self.domain_service.tracks(
            transcript["protein_sequence"], enact_domains, canonical, accession or "",
            alignment=alignment, chain=chain, pdb_id=pdb_id, approximate=approximate)

        if not accession:
            for name in ("ECOD", "TED"):
                tracks[name] = {"source": name, "origin": "", "status": "not_applicable", "domains": [],
                                "message": "UniProt lists no entry for this gene to take domains from."}

        relations = exon_domain_relations(tracks, transcript["exons"])
        result = {"transcript_id": transcript_id, "accession": accession, "approximate": approximate,
                  "structure": structure,
                  "tracks": tracks, "domains": relations["domains"], "per_exon": relations["per_exon"],
                  "checks": verify.check_domains(relations["domains"], transcript)}

        with state.lock:
            state.domain_cache[key] = result

        if self.echo:
            from .report import format_domains
            self.echo(format_domains(result))

        return result

    # ------------------------------------------------------------------
    # Superposition: end-to-end alignment of two isoforms
    # ------------------------------------------------------------------

    def align_isoforms(self, gene_a, transcript_a, gene_b, transcript_b):
        """Global alignment of the protein sequences of two RefSeq isoforms (possibly of different genes)."""

        a = self._state(gene_a).transcript(str(transcript_a).strip())
        b = self._state(gene_b).transcript(str(transcript_b).strip())
        result = global_alignment_pairs(a["protein_sequence"], b["protein_sequence"])
        result.update({"transcript_a": a["transcript_id"], "transcript_b": b["transcript_id"]})
        return result

    # ------------------------------------------------------------------
    # Everything ENACTdb provides
    # ------------------------------------------------------------------

    def enact_full(self, gene_id, transcript_id=None):
        """The complete ENACTdb record of a gene, decoded (see enact_export), optionally for one isoform."""

        state = self._state(gene_id)
        export = build_export(state.raw)
        export["checks"] = verify.check_enact_export(export)

        if transcript_id:
            tid = str(transcript_id).strip()
            transcripts = [t for t in export["transcripts"] if t["transcript_id"] == tid]
            if not transcripts:
                raise TranscriptNotFound(
                    f"Transcript {tid} is not part of gene {state.gene_id}.",
                    hint="Choose one of the transcripts listed for this gene.")
            export["transcripts"] = transcripts
            export["exons"] = [e for e in export["exons"] if tid in e["in_transcripts"]]
            export["gene"] = {**export["gene"], "transcripts": 1, "exon_records": len(export["exons"])}

        return export

    # ------------------------------------------------------------------
    # SIFTS alignment
    # ------------------------------------------------------------------

    def sifts_alignment(self, pdb_id, accession=None, chain=None, source="auto", refresh=False):
        """The fixed SIFTS UniProt-to-PDB alignment (standalone: no gene needed)."""

        if refresh:
            self.sifts.refresh = True
            self.sifts._memory.clear()
        try:
            if accession is None:
                by_accession = self.pdbe.uniprot_segments(pdb_id)
                candidates = [a for a, segs in by_accession.items()
                              if any(chain is None or s.get("chain_id") == chain for s in segs)]
                if len(candidates) != 1:
                    raise InvalidInput(
                        f"{pdb_id} maps to {len(candidates)} UniProt accessions"
                        + (f" ({', '.join(candidates)})" if candidates else "") + ".",
                        hint="Choose one with --accession (and --chain).")
                accession = candidates[0]
            return self.sifts.get(pdb_id, accession, chain, None, source=source)
        finally:
            if refresh:
                self.sifts.refresh = False

    def sifts_for_isoform(self, gene_id, transcript_id, pdb_id, chain, source="auto", refresh=False):

        state = self._state(gene_id)
        transcript = self._isoform_record(state, transcript_id)
        accession = state.pdb_accession.get(transcript_id)
        if not accession:
            self.gene_mapping(state.gene_id)
            accession = state.pdb_accession.get(transcript_id)
        if not accession:
            raise InvalidInput(f"{transcript_id} has no UniProt isoform with a perfect match.",
                               hint="SIFTS alignments are listed for isoforms that pass step 1.")
        if refresh:
            self.sifts.refresh = True
            self.sifts._memory.clear()
        try:
            return self.sifts.get(pdb_id, accession, chain, transcript["protein_sequence"], source=source)
        finally:
            if refresh:
                self.sifts.refresh = False

    # ------------------------------------------------------------------
    # Structure files
    # ------------------------------------------------------------------

    def structure_file(self, source, structure_id):

        if source == "pdb":
            return self.pdb_store.path(structure_id)

        if source == "af":
            prediction = self._af_models.get(structure_id)
            if prediction is None:
                # the model list may not be loaded in this process (e.g. a restart): resolve it from the model id
                match = re.match(r"^AF-([A-Z0-9]+)(?:-\d+)?-F\d+$", str(structure_id))
                if match:
                    try:
                        for item in self._predictions_for(match.group(1)):
                            self._af_models[item.get("modelEntityId")] = item
                    except ExonViewError:
                        pass
                    prediction = self._af_models.get(structure_id)
            if prediction is None:
                raise StructureUnavailable(
                    f"AlphaFold model {structure_id} is not known yet.",
                    hint="Search the gene first so that its AlphaFold models are listed.")
            return self.alphafold.download_structure(prediction, "cif")

        raise InvalidInput(f"Unknown structure source '{source}'.")
