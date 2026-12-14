# Changelog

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
