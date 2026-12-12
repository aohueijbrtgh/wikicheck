#!/bin/sh
# Builds dist/wikicheck-extension.zip for Chrome (no dev tools, tests or keys).
#   ./build.sh            development build (keeps the self-reload hook used while testing)
#   ./build.sh --release  Chrome Web Store build: also removes devreload.js and its handler
set -e
cd "$(dirname "$0")"
mkdir -p dist
rm -f dist/wikicheck-extension.zip
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
# Only what the extension needs: the top-level scripts, pages and styles, the manifest, the licence and
# privacy notice, the PNG icons and the vendored libraries. Anything else (tests, tools, keys, notes) stays out.
# tools/install-wikicheck.ps1 copies the same set; keep the two lists in step.
zip -q "$STAGE/all.zip" ./*.js ./*.html ./*.css manifest.json LICENSE PRIVACY.md icons/*.png
zip -qr "$STAGE/all.zip" lib
if [ "$1" = "--release" ]; then
  mkdir "$STAGE/x"
  (cd "$STAGE/x" && unzip -q ../all.zip)
  rm "$STAGE/x/devreload.js"
  node -e '
    const fs = require("fs"), dir = process.argv[1];
    const m = JSON.parse(fs.readFileSync(dir + "/manifest.json", "utf8"));
    for (const c of m.content_scripts) c.js = c.js.filter((f) => f !== "devreload.js");
    fs.writeFileSync(dir + "/manifest.json", JSON.stringify(m, null, 2) + "\n");
    const bg = fs.readFileSync(dir + "/background.js", "utf8");
    const out = bg.replace(/^[ \t]*\/\/ DEV-ONLY-START[\s\S]*?\/\/ DEV-ONLY-END\n/m, "");
    if (out === bg || /devReload/.test(out)) { console.error("could not remove the devReload handler"); process.exit(1); }
    fs.writeFileSync(dir + "/background.js", out);
  ' "$STAGE/x"
  (cd "$STAGE/x" && zip -qr "$OLDPWD/dist/wikicheck-extension.zip" .)
  echo "Built dist/wikicheck-extension.zip (release: no dev reload hook)"
else
  cp "$STAGE/all.zip" dist/wikicheck-extension.zip
  echo "Built dist/wikicheck-extension.zip (development)"
fi
