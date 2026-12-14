ExonView3D data directory

Everything ExonView3D downloads is stored here and reused on later runs.
  manifest.jsonl         log of every download (time, URL, bytes, sha256, file)
  api/<service>/         raw API responses (JSON/XML/text)
  structures/pdb/        PDB mmCIF files
  structures/alphafold/  AlphaFold DB models
  sifts/                 SIFTS UniProt-to-PDB residue alignments, fixed once saved

Run with --refresh to download again, --offline to use only these files.
It is safe to delete this folder; it is recreated and refilled on demand.
