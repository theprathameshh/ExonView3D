# Example: TP53 in Homo sapiens (NCBI Gene ID 7157)

Run these in an empty folder; the data directory `./exonview3d_data` is created there.

## In the terminal

    exonview3d check
    exonview3d map TP53 --tsv tp53_steps.tsv
    exonview3d map TP53 --isoform NP_000537.3 --evaluate all
    exonview3d domains TP53 --isoform NP_000537.3 --tsv tp53_domains.tsv
    exonview3d sifts 1TUP --chain A --show 30 --tsv 1tup_A.tsv
    exonview3d data --list 10

* `map` prints the three step tables (RefSeq to UniProt, UniProt to PDBe, AlphaFold DB); with `--isoform` it adds the PDB
  candidates (all evaluated) and the exon table with complete, partial and missing exons.
* `domains` prints the three domain tracks and, per domain, the exons that form it (exon ordinals; `*` = only part of the
  exon lies in the domain).
* `sifts` prints the SIFTS alignment of the entry and where it was saved.
* `data` shows what the data directory holds.

`enactdb_exons_NP_000537.3.txt` is the exon part for the canonical isoform from the real ENACTdb record
(10 coding exons, 393 aa; exon 1 of the gene is untranslated).

## In the viewer

    exonview3d serve --gene TP53 --isoform NP_000537.3

1. The mapping table lists the 15 RefSeq isoforms; the canonical one opens with its best PDB structure.
2. In **Sequence and exons**, the track view puts the exons, ECOD, TED and Pfam domains, secondary structure and
   disorder on one axis. Hover an exon to see a band across all domain rows; hover a domain to see which exons it spans
   (`4* 5 6 7 8*`: exons 4 and 8 only partly inside). *Zoom to sequence* shows the residues.
3. *Colour the 3D structure by* TED (or ECOD, Pfam) colours the structure by domain; click a domain to select it.
4. Open **UniProt ↔ PDB alignment (SIFTS)** to see the residue alignment the exon status is based on.
5. Use *next* to move to the other isoforms: those that differ from every UniProt isoform show projected (`≈`) TED and
   ECOD domains but no exon status on a structure.

## Things worth checking

* Which isoforms pass step 1 (100 % / 100 %), and the UniProt accession each gets.
* For the DNA-binding domain, which exons contribute residues (the canonical DNA-binding domain spans several exons), and
  how many of its residues are observed in the chosen PDB chain.
* Isoforms that fail step 1 show how close the nearest UniProt isoform is, and are not coloured.

## Test files for 1.0

See `TESTING.md` in the repository root: `exonview3d verify TP53 --out tp53_verify` writes the report files from live data.
`pfam_domain_gaf_NP_000537.3.txt` and `enactdb_exons_NP_000537.3.txt` in this folder come from the real ENACTdb record alone
(no network, no structure); the G/A/F numbers in the first file were checked by hand against the exon ranges.
