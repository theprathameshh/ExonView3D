# ExonView3D 1.0.0

![logo](exonview3d/assets/logo.png)

Search a gene, map every RefSeq isoform to UniProt isoforms and PDB entries, colour the structure by exon, and see how
exons form ECOD, TED and Pfam domains. Exon annotation comes from ENACTdb. The viewer is Mol* with the ExonView3D panel
on its left; everything it shows is also printed in the terminal.

## Quick start

    conda env create -f environment.yml && conda activate exonview3d     # or: python -m venv venv && source venv/bin/activate
    pip install -e .
    exonview3d check                           # is every service reachable?
    exonview3d serve                           # opens http://127.0.0.1:8765
    exonview3d serve --gene TP53               # search on start

    exonview3d map TP53 --isoform NP_000537.3  # stepwise mapping, structures, exon table (terminal)
    exonview3d domains TP53 --isoform NP_000537.3
    exonview3d sifts 1TUP --chain A            # the fixed SIFTS alignment
    exonview3d enact TP53 --out tp53_enact     # everything ENACTdb provides, as JSON and tables
    exonview3d verify TP53 --out tp53_verify   # whole pipeline on live data, every number checked, report files written
    exonview3d data                            # what is stored in the data directory

Every command lists all its options with descriptions: `exonview3d <command> --help`.
Behind a network that inspects TLS, add `--ca-bundle combined-ca.pem` (or set `EXONVIEW3D_CA_BUNDLE`).

## The data directory

Everything that is downloaded is kept in **`./exonview3d_data`**, in the folder you start the program from
(`--data-dir DIR` or `EXONVIEW3D_DATA_DIR` change it). Saved files are reused, so a repeated search gives the same result and
works offline (`--offline`); `--refresh` downloads again.

    exonview3d_data/
        manifest.jsonl          one line per download: time, URL, size, sha256, file
        api/<service>/          raw responses: ENACTdb, NCBI_Gene, UniProt, PDBe, SIFTS, TED, ECOD, AlphaFold_DB
        structures/pdb/         PDB mmCIF files
        structures/alphafold/   AlphaFold DB models
        sifts/                  fixed UniProt-to-PDB alignments (TSV) with provenance (JSON)

## What happens when you search a gene

| step | what | rule |
|---|---|---|
| 0 | gene name or NCBI Gene ID, organism (Homo sapiens for now) | symbols are resolved through NCBI Gene; ENACTdb is queried by Gene ID |
| 0 | ENACTdb record | RefSeq isoforms, exons (EUIDs), protein ranges, Pfam, disorder, secondary structure |
| 1 | RefSeq isoform to UniProt isoform | pairwise global alignment against every isoform of the gene's UniProt entries (reviewed first). Pass only at **100 % identity and 100 % coverage**. The accession is shown as UniProt gives it (`P04637`, `P04637-2`), next to the RefSeq link UniProt declares itself. |
| 2 | UniProt isoform to PDB | PDBe lists the entries; the residue alignment is the **fixed SIFTS alignment** (no alignment by ExonView3D). Candidates are ordered **X-ray diffraction, then electron microscopy, then NMR**; inside a method by PDBe coverage, then resolution. The best usable candidate is shown; all can be shown. The chain count is the number of distinct (entry, chain) pairs, next to the number of entries and chains per method. |
| 3 | AlphaFold DB | checked for **every** isoform. An identical model (100 % / 100 %) is coloured residue for residue; the closest other model is coloured through a pairwise alignment and marked approximate (≈). |
| 4 | exon status | per exon on the chosen structure, from the SIFTS alignment |
| 5 | domains | three tracks projected onto the isoform; exons that form each domain |

Coverage counts against the longer of the two sequences, so 100 % / 100 % means identical sequences.

Isoforms are listed **NP_ before XP_** (then by accession number) everywhere: the mapping table, prev / next, the terminal
tables and the exports.

### Exon status

| status | rule | opacity |
|---|---|---|
| complete | every residue observed (coordinates present) and identical | 100 % |
| partial | some residues observed, but not all or not all identical | 60 % |
| missing | no residue observed | 10 % (not drawn in 3D: no atoms; shown in the panel) |

The rule is one function: `classify_exons` in `exonview3d/mapping.py`.

### The fixed SIFTS alignment

SIFTS (PDBe) is the authority for which UniProt residue corresponds to which PDB residue. ExonView3D takes it as given:

* **xml** (preferred): `https://www.ebi.ac.uk/pdbe/files/sifts/<pdb>.xml.gz`, residue by residue, including "not observed".
* **api**: PDBe `mappings/uniprot/<pdb>` segments combined with the mmCIF file (author numbering from `_pdbx_poly_seq_scheme`).
* `auto` tries xml first. If the XML maps the chain to another UniProt accession, no residues are returned (the entry is not used).

The alignment is written once to `exonview3d_data/sifts/<PDB>_<ACCESSION>_<chain>_<source>.tsv` with a `.json` provenance
file (source URLs, time, SIFTS release if given, sha256, counts) and **reused unchanged** afterwards; only `--refresh`
rebuilds it. Exon status and domain mapping are computed from this file. In the viewer: *UniProt ↔ PDB alignment (SIFTS)*
section (view, choose the source, download TSV). In the terminal: `exonview3d sifts 1TUP --chain A --show all --tsv 1tup_A.tsv`.

Columns: UniProt accession, UniProt position and residue, PDB id, author chain, label asym id, `label_seq_id` (entity
position), author residue number and insertion code, PDB residue, observed (1 = coordinates present), identical.

## Domains and the track view

The **Sequence and exons** section of the left panel starts with a Nightingale-style track view. All tracks share one axis
(residues of the RefSeq isoform), so you can read straight down from an exon to the domains that cover it:

| row | content |
|---|---|
| overview | whole protein with the visible window (click or drag to move) |
| ruler | residue numbers |
| Exons | one block per exon in its colour (opacity = complete / partial / missing on the shown structure), ordinal and EUID |
| Sequence | the residues, once you zoom in (*Zoom to sequence*), coloured by exon; dotted = not observed in the structure |
| ECOD | ECOD domains of the shown PDB chain; without a PDB structure, the AlphaFold-based ECOD domains of the UniProt entry |
| TED | The Encyclopedia of Domains (AlphaFold DB models) |
| Pfam | the Pfam domains ENACTdb provides for the isoform |
| Sec. struct. | helices (coils) and strands (arrows) from ENACTdb |
| Disorder | disordered regions from ENACTdb (IUPred3) |
| structure | the residues present in the shown PDB chain or AlphaFold model |

**Seeing the overlap.** Dashed vertical guides run from every exon boundary through all tracks. Hover or click an exon: a
band marks its residues across every domain row and the domains it takes part in are outlined. Hover or click a domain: a
band marks its residues across the exon row, the exons that contribute are outlined, and the line under the view says which
exons they are (`4* 5 6 7 8*`: exons 4 and 8 only partly inside the domain) and whether the domain lies within one exon or
spans several. Domain names are inside the bars, and the tooltip lists the exons. Buttons: *Zoom out*, `−`, `+`, *Zoom to
sequence*, *Zoom to selection*; drag to pan; Ctrl+wheel to zoom.

The table *Domains and the exons that form them* gives the same information per domain (residues, exons with overlap, share
observed in the structure) and the **G / A / F composition** of the domain: the number of constitutive (G), alternate (A) and
facultative (F) exons (EUID block II), the total number of exons that have at least one residue in the domain, and the
frequency of each class = count / total. G + A + F + other = total is checked for every domain. *Colour the 3D structure by* Exons / ECOD / TED / Pfam recolours the structure; clicking a
domain selects its residues in 3D.

**Where each track comes from.** Pfam, secondary structure and disorder come from the ENACTdb record. TED
(`ted.cathdb.info/api/v1/uniprot/summary/<acc>`, canonical UniProt numbering) and ECOD (`/domains/uniprot/<acc>` for the
AlphaFold-based domains, `/domains/pdb/<id>` for a PDB chain, author numbering) come from their own APIs.
PDB-based tracks reach the isoform through the fixed SIFTS alignment; TED and AlphaFold-based ECOD are
projected through an alignment of the isoform to the canonical UniProt sequence.

**Isoforms that are not identical to a UniProt isoform** (step 1 failed) still get TED and ECOD tracks, projected by
alignment to the closest UniProt isoform, marked `≈` ("approximate") with the identity and coverage of that match. They get
no PDB-based tracks and no exon status on a structure.

In the terminal: `exonview3d domains TP53 --isoform NP_000537.3`.

## The viewer

The ExonView3D panel is on the left of the Mol* viewer (drag the divider to resize); Mol* tools are on the right as usual.

* **Search** with organism list; example genes.
* **Isoforms** mapping table: steps 1, 2, 3, declared UniProt link, identity and coverage; click a row or use *prev / next*.
* **Isoform** information from ENACTdb and the **Structures** table (PDB chains with coverage, identity, exon counts).
* **Sequence and exons**: the track view, *Colour the 3D structure by*, sequence rows coloured by exon, exon table (EUID,
  status, coverage, identity; `info` shows decoded EUID blocks, coordinates, inclusion frequency, disorder).
* **Domains and the exons that form them** and **UniProt ↔ PDB alignment (SIFTS)** (view, choose the source, download TSV).
* TSV export of the isoform mapping, exons and domains.

## Superimpose tab (1.1)

Pick two structures of two RefSeq isoforms (load more isoforms from the tab) and choose the method:
**end to end** (global Needleman-Wunsch alignment of the two protein sequences, fit on all aligned residues observed in both structures)
or **constitutive exons only** (fit on exons that both isoforms contain with the same exon identifier and that are G or F in ENACT;
alternate exons are not used). The fit uses Mol*'s own `superpose`; the result card gives the RMSD of the fit, the number of C-alpha pairs and
exons used, and the RMSD over all exons the structures share. The structure that is chosen second moves; the first stays in place.

## Selecting exons, dimming, several structures

* **Selection.** Click an exon (track, sequence or table) to select it, click again to deselect, click others to add; Shift+click
  selects a range; *Clear selection*, *Select all*, *Invert*, *Zoom to selection*, *Reset view* and Esc are in the selection bar.
* **Dimming.** While something is selected, everything else in the 3D view (other exons, grey residues, other chains, ligands) is
  drawn at 12 % of its opacity.
* **Colour by exons is the default** for every structure that is loaded. The same exon has the same colour in every isoform.
* **Compare structures.** *+ add* in the Structures table (PDB or AlphaFold DB, any isoform) adds a structure to the scene; with
  *keep structures…* switched on, choosing another isoform adds its structure as well. Residues are paired exon by exon (an exon has
  one amino-acid sequence wherever it occurs), only residues observed in both structures are used, and *Superpose* fits C-alpha atoms
  with Mol*'s own superposition routine on all shared exons or only on the selected exons. The table lists every exon of every loaded
  isoform: complete / partial / not observed / not in this isoform, and the RMSD of each exon after the fit.

## Everything ENACTdb provides

`exonview3d enact TP53 --out DIR` (or the *ENACTdb record* section of the panel) writes `enactdb_full.json` (decoded, with the
untouched record under `raw`) and tab-separated tables: `gene`, `domain_codes`, `transcripts`, `transcript_exon_regions` (every region,
including UTR and intron-retention entries), `exons`, `exon_sequences_per_transcript`, `transcript_domains`,
`transcript_secondary_structure`. Also served as `/api/v3/gene/<id>/enact` and `/api/v3/gene/<id>/isoform/<refseq>/enact`.

## Number checks

Every reported number is recomputed by a second route (`exonview3d/verify.py`) and the result is shown as *checks* in the panel and the
terminal: exon status counts, residue totals, chain and entry counts, ordering, domain G/A/F counts and frequencies, and ENACTdb's own
exon counts against the regions. `exonview3d verify TP53 --out DIR` runs everything on live data and writes the report files.

## Verification status

* `pytest` runs the tests that use **real data only** (the real ENACTdb TP53 record and real AlphaFold DB models in `tests/data`).
  Tests that use fabricated UniProt / PDBe / SIFTS / structure responses are marked `fabricated`, are not run by default
  (`pytest -m fabricated`) and are never to be reported as results. See `TESTING.md`.
* `frontend/test.sh` tests the exon pairing, superposition and per-exon RMSD on two real AlphaFold DB models.
* The extension compiles against Mol* v5.13.1 and the viewer bundle builds.
* **Not tested here** (the build environment could not reach UniProt, PDBe, SIFTS, NCBI, AlphaFold DB, TED, ECOD or ENACTdb and had no
  browser): live service calls and rendering in a real browser (colouring, dimming, selection, superposition on screen). Run
  `exonview3d verify TP53` (see `TESTING.md`) and look at the viewer; send the output if anything looks wrong.

## Previous verification status (0.4.0, kept for reference)

* 81 automated tests pass (`pytest`): the whole pipeline on the real TP53 ENACTdb and AlphaFold records with fabricated
  UniProt, PDBe, SIFTS, TED and ECOD responses, offline replay from the data directory, fixed SIFTS files, the command line,
  and the web panel running in jsdom against the live server.
* The extension compiles against Mol* v5.13.1 and the viewer bundle builds.
* **Not tested here** (the build environment had no access to these services and no browser): live calls to UniProt, PDBe,
  SIFTS, NCBI, AlphaFold DB, TED and ECOD, and rendering in a real browser. These rest on the documented formats: UniProt
  RefSeq cross-references with `isoformId`; PDBe `best_structures` and `uniprot` mappings; the SIFTS XML
  structure (`residue`, `crossRefDb`, `Not_Observed`); the TED summary (`chopping`); the ECOD API (`range` in
  author numbering). Run `exonview3d check`, then `exonview3d map TP53 --isoform NP_000537.3`, and send the output if a step
  or track looks wrong.

## Rebuilding the front end

The viewer in `exonview3d/web/static/` is prebuilt. To change the panel: `./frontend/build.sh` (Node 22 or newer).
`tools/make_logo_assets.py` rebuilds the logo files from the original PNG.
