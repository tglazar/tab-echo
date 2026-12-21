#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(node -p "require('./public/manifest.json').version")"
OUTPUT_FILE="tab-echo-v${VERSION}.zip"

pnpm build

rm -f "$OUTPUT_FILE"

(
  cd dist
  zip -r "../${OUTPUT_FILE}" . -x "*.map" ".DS_Store" "Thumbs.db"
)

echo "Packaged ${OUTPUT_FILE} ($(du -h "${OUTPUT_FILE}" | cut -f1))"
