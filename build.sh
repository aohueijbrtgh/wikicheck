#!/bin/sh
# Builds dist/wikicheck-extension.zip for Chrome (no dev tools, no keys).
set -e
cd "$(dirname "$0")"
mkdir -p dist
rm -f dist/wikicheck-extension.zip
zip -qr dist/wikicheck-extension.zip . -x '.git/*' -x 'dist/*' -x 'dev/*' -x '*.pem' -x '*.crx' -x 'build.sh' -x 'README.md' -x '.gitignore'
echo "Built dist/wikicheck-extension.zip"
