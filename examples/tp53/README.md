# Example: TP53 in Homo sapiens (NCBI Gene ID 7157)

## In the terminal

    exonview3d map TP53 --tsv tp53_steps.tsv
    exonview3d map TP53 --isoform NP_000537.3 --evaluate all

The first command prints three tables (step 1 RefSeq to UniProt, step 2 UniProt to PDBe, step 3 AlphaFold DB) and
writes them to `tp53_steps.tsv`. The second adds the PDB candidates of the canonical isoform (all evaluated) and the
exon table with status, coverage and identity.

`enactdb_exons_NP_000537.3.txt` is the exon part for the canonical isoform from the ENACTdb record
(10 coding exons, 393 aa). Exon 1 of the gene is untranslated and is not listed.

## In the viewer

    exonview3d serve --gene TP53

1. The gene resolves to 7157 and the mapping table lists the 15 RefSeq isoforms.
2. The first isoform with a structure opens. Use `prev` / `next` or click a row to move through the isoforms.
3. In **Structures**, check which PDB chains PDBe lists for the isoform, their observed coverage and identity, and
   which one was chosen. `show` loads another one.
4. In **Sequence and exons**, check the complete, partial and missing counts. Exons covered by the chosen entry are
   solid, partially covered ones are 60 % opaque, exons with no residues in the entry are 10 % in the panel.
5. Click an exon in the table or the sequence to focus it in 3D. Use the Mol* controls on the right for measurements
   or other representations.
