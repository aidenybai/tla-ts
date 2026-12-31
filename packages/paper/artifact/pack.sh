#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="${1:-$ROOT/packages/paper/artifact/dist}"
STAGE="$OUT/tla-ts-cav-artifact"
rm -rf "$STAGE"
mkdir -p "$STAGE"

git -C "$ROOT" archive --format=tar HEAD | tar -x -C "$STAGE"
cp "$ROOT/packages/paper/artifact/README.md" "$STAGE/README.md"
cp "$ROOT/packages/paper/artifact/LICENSE" "$STAGE/LICENSE"
cp "$ROOT/packages/paper/artifact/Dockerfile" "$STAGE/Dockerfile"
cp "$ROOT/packages/paper/artifact/run-smoke.sh" "$STAGE/run-smoke.sh"
cp "$ROOT/packages/paper/artifact/run-all.sh" "$STAGE/run-all.sh"
cp "$ROOT/packages/paper/artifact/.zenodo.json" "$STAGE/.zenodo.json"
cp "$ROOT/packages/paper/artifact/CITATION.cff" "$STAGE/CITATION.cff"
chmod +x "$STAGE/run-smoke.sh" "$STAGE/run-all.sh"

if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
  docker build -f "$STAGE/Dockerfile" -t tla-ts-cav-artifact "$STAGE"
  docker save tla-ts-cav-artifact | gzip > "$STAGE/image.tar.gz"
fi

(
  cd "$OUT"
  rm -f tla-ts-cav-artifact.zip
  zip -r tla-ts-cav-artifact.zip tla-ts-cav-artifact >/dev/null
)
echo "wrote $OUT/tla-ts-cav-artifact.zip"
sha256sum "$OUT/tla-ts-cav-artifact.zip"
