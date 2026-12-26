#!/usr/bin/env bash
set -euo pipefail
for commit in "$@"; do
  name=${commit:0:7}
  rm -rf packages/tla-ts/src packages/tla-ts/scripts packages/tla-ts/dist
  git checkout -q "$commit" -- packages/tla-ts
  bun run --cwd packages/tla-ts build > dist.txt 2>&1 || { tail -20 dist.txt; exit 1; }
  cp -R packages/tla-ts/dist "packages/tla-ts/dist-$name"
  rm -f "$PWD/units.jsonl"
  bun bench/matrix.ts record "$PWD/units.jsonl"
  mkdir -p "native/$name"
  bun packages/tla-ts/scripts/build-aot.ts --outfile "$PWD/native/$name/tla" --units "$PWD/units.jsonl" > build.txt 2>&1 || { tail -20 build.txt; exit 1; }
done
