# Front end (Mol* + ExonView3D extension)

`extension/exonview3d/` is TypeScript that is compiled *into* the Mol* viewer:

| file | purpose |
|---|---|
| `panel.tsx` | search, stepwise mapping table, isoform navigation, structure candidates, sequence view, exon table |
| `scene.ts` | Mol* operations: load the structure, one cartoon component per exon (opacity 100/60/10 %), highlight/select/focus |
| `api.ts`, `types.ts` | client for the `/api/v3` backend and its data shapes |
| `index.ts`, `style.ts` | registers the extension and docks the panel left of the viewer |

`patches/viewer-index.html` is the Mol* viewer page with the dock + viewer layout.

The shipped `exonview3d/web/static/` is already built. Rebuild only if you change the TypeScript:

    nvm install 22 && nvm use 22
    ./frontend/build.sh

The extension was written and type-checked against Mol* **v5.13.1**; other releases may need small changes.
