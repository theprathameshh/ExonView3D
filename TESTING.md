# Testing ExonView3D 1.0 on TP53

Everything below uses **live data** (ENACTdb, NCBI, UniProt, PDBe, SIFTS, AlphaFold DB, TED, ECOD). No generated or demo
files are involved: every output file is made from the services' responses, which are kept in `./exonview3d_data`
(with `manifest.jsonl`: time, URL, size and sha256 of every download).

## 1. Install and check the services

    pip install -e ".[test]"
    exonview3d check

## 2. Run the whole analysis, check every number, write the files

    exonview3d verify TP53 --out tp53_verify --no-banner
    exonview3d verify TP53 --isoform NP_000537.3 --evaluate all --out tp53_verify_all --no-banner

`tp53_verify/` then holds: `report.txt` (full log), `checks.json` (every check, passed or failed), `mapping.json`,
`<isoform>_structures.json`, `_isoform.json`, `_evaluation.json`, `_domains.json`, `_exons.tsv`, `_domains.tsv` (with the
G/A/F counts and frequencies), `enactdb/` (all ENACTdb tables and `enactdb_full.json`) and `downloads_manifest.jsonl`.
The exit code is 1 if any check failed.

## 3. Individual files

    exonview3d map TP53 --tsv tp53_steps.tsv --no-banner > tp53_map.txt
    exonview3d map TP53 --isoform NP_000537.3 --evaluate all --no-banner > tp53_NP_000537.3.txt
    exonview3d domains TP53 --isoform NP_000537.3 --tsv tp53_domains.tsv --no-banner > tp53_domains.txt
    exonview3d enact TP53 --out tp53_enact --no-banner
    exonview3d sifts 1TUP --chain A --show all --tsv 1tup_A_sifts.tsv --no-banner

## 4. Unit tests (real data only)

    pytest                      # real ENACTdb TP53 record + real AlphaFold DB models in tests/data
    pytest -m fabricated        # regression tests with fabricated service responses: never report these as results
    ./frontend/test.sh          # exon pairing / superposition / per-exon RMSD on two real AlphaFold models

## 5. In the viewer (what to look at, and report)

    exonview3d serve --gene TP53 --isoform NP_000537.3

1. The mapping table lists NP_ isoforms first; the chains column reads "N chains, M entries".
2. In *Structures*, the first rows are X-ray structures; AlphaFold DB models of the isoform are listed with identical / approximate.
3. The 3D structure is coloured by exons on load. Click several exons: the rest fades; *Clear selection* restores it.
4. *Domains and the exons that form them*: G / A / F counts, total and frequencies.
5. *+ add* an AlphaFold model and a PDB chain (or another isoform), *Superpose*, read the exon table.

Files to attach to a GitHub report: `tp53_verify/report.txt`, `tp53_verify/checks.json`, and a screenshot of the viewer.
