# Changelog

## 1.0.0 (update)

* **Summary and picker.** After a search the panel opens with a short summary of the protein and its mappings and a row of isoform buttons;
  the large mapping table is now a closed section with one line per isoform (best UniProt match and best structure only).
* **Best mapping only.** Step 1 returns the best UniProt match (100 % identity and coverage when there is one, otherwise the closest
  and the next closest); step 3 and the structure list return only the best model and the best usable PDB chain
  (`/api/v3/.../structures?full=1` and the terminal commands still give the full tables).
* **Superimpose tab.** Superposition moved to its own tab: pick two structures (of two RefSeq isoforms), load further isoforms from the tab,
  choose the method, superpose. Method 1, end to end: global alignment of the two isoforms (Needleman-Wunsch with affine gaps, BLOSUM62,
  `/api/v3/align`), fit on all aligned residues observed in both structures. Method 2, constitutive exons only: fit on exons that both
  isoforms contain with the same exon identifier and that are G or F (alternate exons are not used). Fitting uses Mol*'s `superpose`.
* **Nothing is lost when another isoform is chosen.** Structures and their information stay loaded; every section shows one block per
  structure; blocks can be collapsed; structures can be hidden or removed from the panel.
* **Panel and Mol* state tree are linked.** Deleting a structure in the state tree removes it from the panel, hiding it there hides it in the
  panel list, and every state update checks that its node still exists (this removes the "Couldn't find node" message).
* **Hidden by default:** ligands, other chains and the residues of the analysed chain that belong to no exon; switches in the panel show them.
* F is called facultative (ENACT: present in all isoforms, splice site varies), not constitutive-like.
* Interface text uses plain words and no decorative symbols.

## 1.0.0 (initial)

* Superposition now uses Mol*'s own `superpose` routine and its transform mechanism. Every structure hangs below a transform node from
  the start, so recolouring, dimming or adding structures no longer moves it back. The separate "Mol* superposition tool" button is gone.
* Exons can be selected from the comparison table (by exon, in every loaded structure).
* Structures section: no bracketed texts; PDB table first, then the AlphaFold DB models.
* With several structures every section shows one block per structure, the reference first, then the added ones.
* Section "ENACTdb records"; header "ExonView3D – Exon resolved structures".
* Components hidden in Mol*'s component panel stay hidden when structures are loaded or recoloured, or exons are selected.

* Follow-up fixes: AlphaFold DB models are listed in their own block above the (long) PDB table and the file route can resolve a
  model by itself; selection / highlight outline is lighter and mostly transparent; colours are more opaque (partial exons 85 %,
  grey residues 60 %, other chains 35 %, faded exons 15 % of their opacity); every section starts closed; ENACTdb downloads are a list
  of buttons; with several structures the 3D view is coloured by structure (default), by shared / unique exons, or by exon, with a
  legend, a card per structure and a switch for the structure the panel describes; new theme (cards, tiles, segmented controls).

* **PDB priority.** Candidates are ordered X-ray diffraction, then electron microscopy, then NMR, then by PDBe coverage and
  resolution; the structure that is selected follows the same order.
* **Selection.** Several exons can be selected (click toggles, Shift+click range); clear selection, select all, invert, zoom to
  selection, reset view, Esc. Everything outside the selection is drawn at 12 % opacity.
* **AlphaFold DB.** Checked for every isoform; all models are listed. Identical models are coloured by exon as before; the closest
  other model is coloured through a pairwise alignment and marked approximate (≈).
* **Chain counts.** Counted as distinct (PDB entry, chain) pairs (PDBe can list a chain once per UniProt segment); entries and chains
  per method are shown next to it.
* **NP_ before XP_** in every list of isoforms.
* **Colour by exons is the default**, and the same exon has the same colour in every isoform.
* **Domain table:** G / A / F counts, total exons and frequencies (count / total) per domain, also in the terminal and the TSV files.
* **ENACTdb:** everything it provides is kept and exported (`exonview3d enact`, API, panel section).
* **Number checks** for every reported number (`verify.py`, `exonview3d verify`). Intron-retention entries are counted as alternate
  exons by ENACTdb (A = counted A + R in all 15 TP53 isoforms); the checks use that rule.
* **Compare structures:** several structures in one scene, exon-wise superposition (Mol* least-squares), presence / absence / status
  matrix and per-exon RMSD.
* **Tests:** real-data tests are the default; tests with fabricated responses are marked `fabricated`.
* Fixed: the README stated 81 tests, the suite had 84 (the numbers are now given from a run).

## 0.4.0

* **Command line.** Every option has a full description (`exonview3d <command> --help`). `--isoform` (also `--transcript`,
  `-t`) is listed under its long name in `map`, `domains`, `serve` and `gene`. New commands `domains`, `sifts`, `data`.
  New options `--data-dir`, `--refresh`, `--offline`, `--no-banner`. `gene` accepts a gene symbol.
* **Viewer.** The left panel is as in 0.3.0. Its "Sequence and exons" section starts with a Nightingale-style track view:
  ruler, overview, zoom (down to the residues), and exons, ECOD, TED, Pfam, secondary structure, disorder and the
  residues present in the structure on one axis, with guides at the exon boundaries and bands that show which exons overlap a
  domain (and the reverse).
* **Logo** in the viewer (panel header, tab icon) and in the terminal (banner).
* **Domains.** Pfam, secondary structure and disorder from ENACTdb; TED and ECOD from their APIs. A table of the exons that form each domain (residues contributed per exon, within one exon or spanning
  several, share observed in the structure); colour the 3D structure by exon or by any domain track; click a domain to
  select it in 3D. Isoforms that differ from every UniProt isoform get projected (approximate) TED and ECOD tracks.
* **SIFTS alignment.** The UniProt-to-PDB residue alignment from SIFTS (XML, or PDBe API plus the structure file) is saved
  once in the data directory and reused unchanged; the exon status and the domain mapping are computed from it. Viewable and
  downloadable in the viewer; `exonview3d sifts` in the terminal.
* **Data directory.** Everything downloaded (API responses, PDB and AlphaFold files, SIFTS alignments, a download manifest)
  is kept in `./exonview3d_data` of the folder the program is run from.
* Fixed: concurrent downloads of the same URL could clash on a temporary file; alignment positions were numpy integers that
  could not be sent as JSON.

## 0.3.0

Gene search, stepwise RefSeq, UniProt, PDBe and AlphaFold DB mapping, exon status (complete, partial, missing) on structures.

## Unreleased

- Render the CLI logo with crisp, nearest-neighbour pixel art.
- Remove the CATH domain track; retain ECOD, TED and Pfam.
- Retry SIFTS REST mappings when an XML file has no rows for the requested UniProt isoform.
- Use the current EMBL-EBI SIFTS XML download locations, with split-file and legacy endpoint fallbacks.
