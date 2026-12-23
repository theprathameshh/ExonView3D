#!/usr/bin/env bash
# Tests of the comparison logic on real AlphaFold data. Needs the Mol* checkout made by build.sh.
#   ./frontend/test.sh [WORKDIR]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/.."
WORK="${1:-$HERE/.build}"
M="$WORK/molstar"
rm -rf "$M/src/extensions/exonview3d" && cp -r "$HERE/extension/exonview3d" "$M/src/extensions/exonview3d"
mkdir -p "$M/src/extensions/exonview3d/tests" && cp "$HERE/tests/compare.test.ts" "$M/src/extensions/exonview3d/tests/"
(cd "$ROOT" && python3 "$HERE/tests/make_fixture.py" "$WORK/compare_fixture.json")
(cd "$M" && npx esbuild src/extensions/exonview3d/tests/compare.test.ts --bundle --platform=node --outfile="$WORK/compare.test.js" --log-level=error)
node "$WORK/compare.test.js" "$WORK/compare_fixture.json" "$ROOT/tests/data/alphafold"
rm -rf "$M/src/extensions/exonview3d/tests"
