# ExonView3D 0.3.0

Search a gene, map every RefSeq isoform to UniProt isoforms and PDB entries, and colour the structure by exon
inside the full Mol* viewer. Exon annotation comes from ENACTdb. Everything shown in the panel is also printed
in the terminal.

## Quick start

    conda env create -f environment.yml && conda activate exonview3d     # or: python -m venv venv && source venv/bin/activate
    pip install -e .
    exonview3d serve                          # opens http://127.0.0.1:8765
    exonview3d serve --gene TP53              # search on start
    exonview3d map TP53                       # the same stepwise tables, terminal only
    exonview3d map TP53 --isoform NP_000537.3 # plus structures and the exon table of one isoform
    exonview3d check                          # tests the connection to ENACTdb, UniProt, PDBe, NCBI, AlphaFold DB

Behind an institutional proxy with certificate inspection, add `--ca-bundle combined-ca.pem`
(the bundle must contain your institution's CA and the public CAs).

## What happens when you search a gene

| step | what | rule |
|---|---|---|
| 0 | gene name or NCBI Gene ID, organism (Homo sapiens for now) | symbols are resolved through NCBI Gene; ENACTdb is queried by Gene ID |
| 0 | ENACTdb record | RefSeq isoforms, exons (EUIDs), protein ranges, domains, disorder, secondary structure |
| 1 | RefSeq isoform to UniProt isoform | pairwise global alignment against every isoform of the gene's UniProt entries (reviewed first). Pass only at **100 % identity and 100 % coverage**. The accession is shown exactly as UniProt gives it (`P04637`, `P04637-2`). The RefSeq link that UniProt itself declares is shown next to it. |
| 2 | UniProt isoform to PDB | PDBe/SIFTS mapping, **no alignment**. All entries are listed; the top candidates are evaluated and the one with the highest observed coverage, then identity, is chosen. A PDB entry is used only when PDBe maps it to the same UniProt accession (canonical or isoform). |
| 3 | AlphaFold DB | checked for isoforms that failed step 1 or have no PDB entry; coloured only when the model matches 100 % / 100 %; otherwise listed with identity and coverage |

Coverage is counted against the longer of the two sequences. An isoform that is a sub-sequence of a UniProt isoform
(for example lacking an exon) therefore does not reach 100 %.

### Exon status on a structure

Per exon, using the residues observed in the structure (coordinates present) and the RefSeq protein:

| status | rule | opacity |
|---|---|---|
| complete | every residue observed and identical | 100 % |
| partial | some residues observed, but not all or not all identical | 60 % |
| missing | no residue observed | 10 % |

A missing exon has no atoms, so it is not drawn in 3D. It stays visible in the panel (track, sequence, table) at 10 %.
Residues of the analysed chain outside any exon are drawn grey (35 %); other chains are a faint grey context.
The rule lives in `exonview3d/mapping.py` (`classify_exons`) if you want to change it.

### Colours

Every exon gets its own colour, for any number of exons: the palette of v0.2.0 (golden-angle hues with alternating
lightness) never runs out. Beyond roughly 20 exons neighbouring hues become hard to tell apart by eye, so use the
exon number, the EUID column, or hover to identify an exon.

## The panel (left of Mol*)

* Search box with organism list and example genes.
* **Mapping table**: one row per RefSeq isoform, with step 1 (UniProt isoform, declared link, status, identity/coverage),
  step 2 (PDBe), step 3 (AlphaFold DB) and the structure that will be used. Click a row to open the isoform.
  Filter, "with a structure only", and TSV export.
* **Isoform**: everything ENACTdb provides (UniProt id, exon scopes, prevalence, disorder, secondary structure, Pfam domains).
  `prev` / `next` walk through the isoforms.
* **Structures**: every PDB chain PDBe lists, with method, resolution, PDBe coverage, and for evaluated entries
  observed coverage, identity, and complete/partial/missing counts. `show` loads one; `evaluate all` evaluates the rest.
* **Sequence and exons**: exon track, the protein sequence with every residue coloured by exon at the status opacity
  (dotted = not observed), and the exon table (EUID, range, status, coverage, identity, prevalence, inclusion frequency,
  disorder, domains). `info` shows the decoded EUID blocks, coordinates, and the per-exon domain/disorder/secondary
  structure strings. Click an exon to select and focus it in 3D; hover in either direction to highlight.

The Mol* controls on the right (components, measurements, representations, selection tools) work on the coloured structure.

## Is every RefSeq isoform in UniProt?

Not necessarily, and the tool reports it per isoform instead of assuming it. UniProt cross-references RefSeq proteins
and records which UniProt isoform a RefSeq protein corresponds to, but that list is not complete, and sequences can
differ by version. In the TP53 record that ENACTdb returned for the tests, 2 of 15 isoforms list a UniProt accession
(both the canonical P04637). Step 1 therefore does not rely on the declared link: it aligns the RefSeq protein to all
isoforms and shows the declared link beside the result (`≠` marks a disagreement).

## TP53 example

See `examples/tp53/README.md`.

## Rebuilding the front end

The viewer in `exonview3d/web/static/` is prebuilt. To change the panel: `./frontend/build.sh` (Node 22 or newer).

## Verification status

* 54 automated tests pass (`pytest`), including the full pipeline on the real TP53 ENACTdb and AlphaFold records with
  fabricated UniProt, PDBe and PDB responses, and the web panel running in jsdom against the live server.
* The extension compiles against Mol* v5.13.1 and the viewer bundle builds.
* **Not tested here:** live calls to UniProt, PDBe, NCBI, AlphaFold DB, and rendering in a real browser (the build
  environment had no network access to them and no browser). These parts rest on the documented API formats:
  `isoformId` in UniProt RefSeq cross-references, PDBe `mappings/best_structures` and `mappings/uniprot` fields, the
  PDBe mmCIF download URL. Run `exonview3d check`, then `exonview3d map TP53`, and send the output if a step looks wrong.
