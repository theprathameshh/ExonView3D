#!/usr/bin/env bash
# Rebuilds the Mol* viewer with the ExonView3D extension and installs it into the Python package.
#
#   ./frontend/build.sh [WORKDIR]
#
# Needs: git, Node.js >= 22 (e.g. `nvm install 22`), python3, internet access (GitHub, npm).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MOLSTAR_VERSION="${MOLSTAR_VERSION:-v5.13.1}"      # the extension is written against this release
WORK="${1:-$HERE/.build}"
TARGET="$HERE/../exonview3d/web/static"
ASSETS="$HERE/../exonview3d/assets"

node -e 'if (+process.versions.node.split(".")[0] < 22) { console.error("Node.js >= 22 is required (found " + process.version + ")"); process.exit(1); }'

mkdir -p "$WORK"
if [ ! -d "$WORK/molstar/.git" ]; then
  git clone --depth 1 --branch "$MOLSTAR_VERSION" https://github.com/molstar/molstar.git "$WORK/molstar"
fi
cd "$WORK/molstar"
[ -d node_modules ] || npm install

rm -rf src/extensions/exonview3d
cp -r "$HERE/extension/exonview3d" src/extensions/exonview3d
cp "$HERE/patches/viewer-index.html" src/apps/viewer/index.html

python3 - << 'PY'
p = "src/apps/viewer/extensions.ts"
s = open(p).read()
if "extensions/exonview3d" not in s:
    s = s.replace("import { ZenodoImport } from '../../extensions/zenodo';",
                  "import { ZenodoImport } from '../../extensions/zenodo';\nimport { ExonView3D } from '../../extensions/exonview3d';", 1)
    s = s.replace("    'kinemage': PluginSpec.Behavior(KinemageExtension),\n",
                  "    'kinemage': PluginSpec.Behavior(KinemageExtension),\n    'exonview3d': PluginSpec.Behavior(ExonView3D),\n", 1)
    assert "ExonView3D" in s, "could not patch extensions.ts (Mol* version differs?)"
    open(p, "w").write(s)
PY

npx tsc -p tsconfig.json --noEmit          # type-check the extension against Mol*
node ./scripts/build.mjs -a viewer --prd

rm -rf "$TARGET" && mkdir -p "$TARGET"
cp -r build/viewer/* "$TARGET/"
rm -f "$TARGET"/*.map "$TARGET/embedded.html" "$TARGET/mvs.html"
cp "$ASSETS/logo.png" "$ASSETS/icon.png" "$TARGET/"
echo "Installed viewer into $TARGET"
