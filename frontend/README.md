# Front end (Mol* + ExonView3D extension)

`extension/exonview3d/` is TypeScript compiled *into* the Mol* viewer. The panel is docked on the left of the full Mol*
viewer (resizable), so all Mol* tools stay available on the structure.

| file | purpose |
|---|---|
| `panel.tsx` | state and actions: search, isoform navigation, structure choice, colour-by, selection and hover |
| `ui-tracks.tsx` | the Nightingale-style track viewer: ruler, navigator, zoom, exons, residues, ECOD, TED, Pfam, secondary structure, disorder, PDB coverage |
| `ui-common.tsx` | mapping table, PDB candidates, isoform info, sequence rows, exon table (as in 0.3.0) |
| `ui-domains.tsx` | domain-exon table and the SIFTS alignment view |
| `scene.ts` | Mol* operations on one or more structures (layers): load, colour by a partition (exons or domains), dim outside a focus, highlight, select, superpose |
| `compare.ts` | exon-aware residue pairing, per-exon RMSD and the presence matrix (pure functions, tested by `test.sh`) |
| `ui-superimpose.tsx`, `ui-enact.tsx` | the *Compare structures* and *ENACTdb record* sections |
| `api.ts`, `types.ts` | client of the `/api/v3` backend and its data shapes |
| `index.ts`, `style.ts` | docks the panel next to the viewer, styles |

`patches/viewer-index.html` is the Mol* viewer page with the dock layout, title and icon.

The shipped `exonview3d/web/static/` is already built. Rebuild only if you change the TypeScript:

    nvm install 22 && nvm use 22
    ./frontend/build.sh

The extension was written and type-checked against Mol* **v5.13.1**; other releases may need small changes.

Test the comparison logic on real AlphaFold models: `./frontend/test.sh` (needs the Mol* checkout made by `build.sh`).
