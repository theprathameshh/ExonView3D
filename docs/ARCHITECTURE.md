# ExonView3D 1.0.0: how it is built and how the information flows

The flowchart is `docs/exonview3d_flow.svg` (open it in a browser). The numbers 0-7 below are the numbers in the chart.
Worked example everywhere: **TP53**, NCBI Gene **7157**, isoform **NP_000537.3** (393 aa, 10 coding exons).

## 1. What the program is

ExonView3D answers one question: *which exon of a gene forms which part of a 3D protein structure?* It has two halves.

* A **Python back end** (`exonview3d/`, about 7,200 lines) downloads gene, protein and structure data from public services,
  keeps every download, and computes, for every exon, whether a structure shows it completely, partly or not at all.
* A **browser front end**: the Mol* molecular viewer (v5.13.1) with an ExonView3D extension (`frontend/extension/exonview3d/`,
  TypeScript) that adds the panel on the left and colours, dims, selects and superposes structures by exon.

The same back end is used by a terminal interface (`exonview3d map TP53 ...`) and by the browser (`exonview3d serve`).

## 2. What is in the folder and what each file does

| Path | Role |
|---|---|
| `pyproject.toml` | package definition; `[project.scripts]` creates the command `exonview3d = exonview3d.cli:main` |
| `exonview3d/cli.py` | all terminal commands (`serve, map, gene, domains, sifts, enact, verify, data, check`) |
| `exonview3d/_http.py`, `datastore.py` | every download goes through them; responses are saved in `exonview3d_data/` with `manifest.jsonl` |
| `exonview3d/enact_client.py` | NCBI Gene resolver (symbol to Gene ID) and the ENACTdb client |
| `exonview3d/exon_parser.py`, `euid.py` | turn the ENACTdb record into exons with protein coordinates; decode exon IDs (EUIDs) |
| `exonview3d/uniprot_client.py` | UniProt entries, isoform sequences, cross references |
| `exonview3d/mapping.py` | pairwise alignment statistics, exon status (`classify_exons`), alignment-based position maps for AlphaFold |
| `exonview3d/pdbe_client.py`, `ranking.py` | PDBe `best_structures`; method order (X-ray, EM, NMR), NP_ before XP_, chain de-duplication and counts |
| `exonview3d/sifts.py`, `pdb_structure.py`, `residue_mapper.py` | SIFTS residue alignment (fixed once saved); mmCIF download and reading |
| `exonview3d/alphafold_client.py` | AlphaFold DB predictions and model files |
| `exonview3d/domains.py` | Pfam (from ENACTdb), TED, ECOD domains; exons per domain; G/A/F counts and frequencies |
| `exonview3d/enact_export.py` | every ENACTdb field, decoded, as JSON and eight tables |
| `exonview3d/verify.py` | second-route recomputation of every reported number (the "checks") |
| `exonview3d/pipeline.py` | the orchestrator `MappingService`: steps 0-7, in-memory state per gene |
| `exonview3d/server.py` | local HTTP server: JSON API `/api/v3/...`, structure files, the built viewer |
| `exonview3d/report.py` | text tables for the terminal |
| `exonview3d/service.py`, `exon_structure_mapper.py` | the earlier (0.2/0.3) interface, kept for compatibility |
| `exonview3d/web/static/` | the built Mol* viewer (`molstar.js`, `molstar.css`, `index.html`) shipped inside the package |
| `frontend/build.sh` | builds the viewer (see section 3) |
| `frontend/extension/exonview3d/*.ts(x)` | the extension: `api.ts`, `panel.tsx`, `scene.ts`, `compare.ts`, `ui-*.tsx`, `style.ts`, `types.ts` |
| `frontend/test.sh`, `frontend/tests/` | tests of exon pairing and Mol* superposition on real AlphaFold models |
| `tests/` | Python tests; `tests/data/` holds the real TP53 ENACTdb record and real AlphaFold files |
| `TESTING.md` | the TP53 commands that write the report files |
| `tools/make_logo_assets.py`, `environment.yml`, `MANIFEST.in` | logo files, conda environment, packaging of the static files |

## 3. How it is built (once, not per search)

1. **Python package.** `pip install -e .` reads `pyproject.toml`, installs `exonview3d` and creates the command `exonview3d`.
2. **Viewer.** `frontend/build.sh [WORKDIR]` (needs git, Node 22, internet):
   it clones Mol* `v5.13.1` from GitHub, runs `npm install`, copies `frontend/extension/exonview3d` into `src/extensions/`,
   copies `frontend/patches/viewer-index.html` over the viewer page, patches `src/apps/viewer/extensions.ts` to register the extension,
   runs `npx tsc --noEmit` (type-check against Mol*), builds the viewer and installs it into `exonview3d/web/static/`.
   The build used for this release finished with no type errors.
3. **Logo.** `python tools/make_logo_assets.py <png>` writes `exonview3d/assets/` (used by the banner and the page).
4. **Tests.** `pytest` (real data only), `pytest -m fabricated` (regression with fabricated responses, never reported),
   `./frontend/test.sh` (exon pairing, RMSD, Mol* `superpose` on two real AlphaFold models), `exonview3d verify TP53` (live data).

## 4. How information flows: the steps, with the TP53 example

Everything below is computed by `exonview3d/pipeline.py` (`MappingService`); each box in the chart names the file that does the work.
All downloads are saved in `exonview3d_data/` (column B of the chart), so a repeated search gives the same answer and works offline
(`--offline`); `--refresh` downloads again.

**Input.** You give `TP53` (or `7157`) to `exonview3d map TP53` or to the search box of the panel.

**0. Resolve the gene** (`enact_client.py`, NCBI esearch). A symbol is turned into an NCBI Gene ID with the organism (default *Homo sapiens*):
`TP53` becomes `7157`. A number is used as it is.

**1. Read the ENACTdb record** (`enact_client.py`, `exon_parser.py`, `euid.py`;
`https://www.iscbglab.in/enactdb/ncbid/7157`). One record holds the gene, its RefSeq transcripts (15 for TP53) and exon records (23),
each exon with an ID (EUID) such as `T.1.A.4.0.0`, its amino acids, coordinates, Pfam domains, secondary structure and disorder.
The parser gives every exon its protein coordinates. For NP_000537.3 the 10 coding exons are:
`D.1.A.2.n.1` 1-25, `D.1.A.3.0.0` 26-32, `T.1.A.4.0.0` 33-125, `T.1.F.5.0.0` 126-186, `T.1.G.6.0.0` 187-224, `T.1.G.7.0.0` 225-261,
`T.1.G.8.0.0` 262-306, `T.1.G.9.0.0` 307-331, `D.1.G.11.0.0` 332-367, `D.1.G.12.0.0` 368-393 (lengths add up to 393).
The third EUID field is the prevalence: G constitutive, A alternate, F facultative. The isoforms are sorted NP_ before XP_ here,
so `NP_000537.3` is first in every list.

**2. Step 1: RefSeq isoform to UniProt isoform** (`uniprot_client.py`, `mapping.align_stats`). UniProt (`rest.uniprot.org`) supplies the
canonical and isoform sequences of P04637. Each RefSeq protein is aligned with every one; the status is **pass** only if the best match
has identity 100 % **and** coverage 100 %. NP_000537.3 is identical to the canonical sequence, so it passes. Only passing isoforms
continue to step 2.

**3. Step 2: UniProt to PDB chains** (`pdbe_client.py`, `ranking.py`). PDBe `best_structures` lists PDB entries and chains for the accession.
The rows are reduced to one per (entry, chain), counted as chains, entries and chains per method, and ordered **X-ray diffraction,
then electron microscopy, then NMR**, then by PDBe coverage and resolution.

**4. Evaluate a structure: exon status** (`sifts.py`, `pdb_structure.py`, `mapping.classify_exons`). For the chosen chain the program
downloads the SIFTS XML (EMBL-EBI FTP), which gives, residue by residue, which UniProt residue is which PDB residue and whether it
was observed; it makes **no alignment of its own**. The mmCIF file comes from PDBe or RCSB. For each exon, residues are counted:
**complete** (all observed and identical), **partial** (some), **missing** (none). The 3D segments of each exon
(`label_asym_id`, residue range) are what the viewer colours. Only the first few candidate chains are evaluated automatically; "evaluate all"
does the rest.

**5. Step 3: AlphaFold DB** (`alphafold_client.py`, `mapping.alignment_position_map`). For every isoform the models of the UniProt entry
are listed (for TP53: `AF-P04637-F1`, `-2-F1` ... `-9-F1`) with identity and coverage. An identical model uses residue n = residue n.
Any other model is aligned pairwise with the isoform (marked approximate, ≈), so exons can still be coloured. Model files come from
`alphafold.ebi.ac.uk`.

**6. Domains and G/A/F** (`domains.py`). Pfam domains come from the ENACTdb record itself; TED (by UniProt accession) and ECOD
(by PDB entry) are queried. For each domain the exons that have at least one residue inside are listed, and with them the number of
G, A and F exons, the total and the frequency (count ÷ total). Check on NP_000537.3 (verified by hand): the Pfam domain P53 (residues 99-289)
touches 5 exons: 3 G, 1 A, 1 F, so G = 0.600, A = 0.200, F = 0.200.

**7. Checks and the complete ENACT export** (`verify.py`, `enact_export.py`). Every number is recomputed a second way (for example the exon status
counts must add up to the number of exons; chains must equal the distinct (entry, chain) pairs; G+A+F+other must equal the exon total of a
domain; ENACTdb's own G/A/F and scope counts must equal the counts from its regions). The result travels with the data as `"checks"`.
`enact_export.py` keeps every ENACTdb field and writes `enactdb_full.json` plus eight tables.

**8. Outputs.** The same results leave in two ways.
*Terminal* (`cli.py`, `report.py`): tables, TSV, JSON; for example `exonview3d verify TP53 --out tp53_verify` writes `report.txt`,
`checks.json`, per-isoform JSON and TSV and the ENACT tables.
*Browser* (`server.py`): `exonview3d serve` starts a server on 127.0.0.1 that serves the viewer and the endpoints
`/api/v3/gene/<id>`, `/isoform/<refseq>`, `/structures`, `/evaluate`, `/domains`, `/enact` and the structure files `/structure/pdb|af/<id>.cif`.

## 5. What happens in the browser

`api.ts` calls the endpoints; `panel.tsx` holds the state and builds the sections (all closed at the start).
Loading a structure: `scene.ts` downloads the mmCIF through the server, places it under a transform node and builds one coloured cartoon
component per exon (colour from the ENACT exon ID, so the same exon has the same colour in every isoform; opacity 100 % complete,
85 % partial). **Selecting** exons (click, Shift+click) selects them in Mol* and lowers the opacity of everything else to 15 % of its value.
Components you hide in Mol*'s component panel are remembered and kept hidden.

**Compare.** Adding a second structure shows one block per structure in every section (reference first). **Superpose** (`compare.ts`, `scene.ts`):
residues are paired exon by exon (an ENACT exon has the same sequence wherever it occurs), only residues observed in both are used, and Mol*'s own
`superpose` routine fits the C-alpha atoms and moves the structure through its transform node. The table of exons then shows
complete / partial / not observed / not in this isoform for each structure and the RMSD of each exon after the fit; clicking a row selects
that exon in every structure. Example on two real AlphaFold models (canonical and isoform 9 = NP_001119589.1):
145 paired residues in 4 shared exons, fit RMSD 12.48 Å (40.29 Å before the fit); 8 of the 12 exons are in only one of the isoforms.

## 6. Where each kind of number comes from

| On screen or in a file | Comes from |
|---|---|
| exons, coordinates, G/A/F, domains (Pfam), secondary structure, disorder | ENACTdb record |
| identity / coverage of an isoform to UniProt | alignment of the RefSeq sequence with UniProt sequences |
| PDB chains, method, resolution, PDBe coverage | PDBe `best_structures` |
| which residue of a PDB chain is which UniProt residue, observed or not | SIFTS XML |
| exon complete / partial / missing | computed from the two lines above (`classify_exons`) |
| AlphaFold identity / coverage, approximate colouring | AlphaFold DB sequence; pairwise alignment |
| TED / ECOD domains | TED and ECOD APIs |
| RMSD, paired residues | Mol* `superpose` on the downloaded coordinates |
| "checks" | `verify.py`, recomputation from the same data |

## 7. Command files cited

`pyproject.toml` (command), `exonview3d/cli.py` (all commands), `frontend/build.sh` (viewer), `frontend/test.sh` and
`frontend/tests/make_fixture.py`, `frontend/tests/compare.test.ts` (superposition test), `tests/test_*.py` (Python tests),
`TESTING.md` (TP53 commands), `tools/make_logo_assets.py`, `environment.yml`, `MANIFEST.in`.

## 8. What has and has not been tested

Tested: the Python logic on the real TP53 ENACTdb record and real AlphaFold models (56 tests), the exon pairing and Mol* superposition
(12.484 Å on the real models), the viewer type-check and build. Not tested in the build environment: live calls to the services and the
rendering in a real browser; `exonview3d verify TP53` and the viewer on your machine do that.
