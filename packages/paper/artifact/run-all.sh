#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
PAPER="$ROOT/packages/paper"
CLI="$ROOT/packages/tla-ts/dist/cli.js"
OUT="${OUT:-$PAPER/study/out}"
MODE="${1:-full}"

mkdir -p "$OUT"

if [ -d /opt/tlaps/lib/tlaps/bin ]; then
  export PATH="/opt/tlaps/lib/tlaps/bin:/opt/tlaps/bin:$PATH"
elif [ -d "$HOME/tlaps/lib/tlaps/bin" ]; then
  export PATH="$HOME/tlaps/lib/tlaps/bin:$HOME/tlaps/bin:$PATH"
fi

if [ ! -f "$CLI" ]; then
  (cd "$ROOT" && bun run --cwd packages/tla-ts build)
fi

echo "overview replay"
(cd "$PAPER" && node study/overview/replay.ts) | tee "$OUT/overview.txt"

echo "RQ1 harnesses and faults"
: > "$OUT/study.jsonl"
while read -r file target; do
  [ -z "$file" ] && continue
  limit=20
  if [ "$MODE" = "subset" ]; then
    limit=2
  fi
  echo "  $file"
  (
    cd "$PAPER/study"
    node study.ts "$file" "$target" "$limit"
    cat study.jsonl >> "$OUT/study.jsonl"
    rm -f study.jsonl
  )
done < "$PAPER/study/harnesses.txt"

echo "RQ2 services"
RECORDED_SERVICES="$PAPER/study/data/services.jsonl"
cp "$RECORDED_SERVICES" "$OUT/services-recorded.jsonl"
: > "$RECORDED_SERVICES"
restore_services() {
  cp "$OUT/services-recorded.jsonl" "$RECORDED_SERVICES"
}
trap restore_services EXIT
for name in bank-unlocked bank-mutex save-limit-2 save-limit-1 loader-clear-before loader-clear-after memoize-clear-after lru-fetch lru-fetch-ignore query-remove query-invalidate persist-default persist-merge; do
  limit=0
  if [ "$name" = "bank-mutex" ] || [ "$name" = "save-limit-1" ]; then
    limit=15
    if [ "$MODE" = "subset" ]; then
      limit=2
    fi
  fi
  echo "  $name"
  (cd "$PAPER/study" && node service/study.ts "$name" "$limit")
done
cp "$RECORDED_SERVICES" "$OUT/services.jsonl"
restore_services
trap - EXIT

echo "RQ2 scale"
RECORDED_SCALE="$PAPER/study/data/scale.jsonl"
cp "$RECORDED_SCALE" "$OUT/scale-recorded.jsonl"
: > "$RECORDED_SCALE"
for name in bank-mutex save-limit-1 loader-clear-after lru-fetch-ignore; do
  echo "  $name"
  (cd "$PAPER/study" && node service/scale.ts "$name")
done
cp "$RECORDED_SCALE" "$OUT/scale.jsonl"
cp "$OUT/scale-recorded.jsonl" "$RECORDED_SCALE"

echo "RQ3 step engine modes"
(
  cd "$PAPER/study"
  rm -f modes.jsonl
  node modes.ts
  mv modes.jsonl "$OUT/modes.jsonl"
)

if [ "$MODE" = "full" ]; then
  echo "RQ3 test262"
  if [ ! -d "$ROOT/packages/tla-ts/tests/conformance/.corpora/test262" ]; then
    echo "fetching test262"
    (cd "$ROOT/packages/tla-ts" && bun run conformance:fetch)
  fi
  (cd "$ROOT/packages/tla-ts" && bun run conformance:test262) | tee "$OUT/test262.txt"
else
  echo "subset: running a prefix of test262"
  (cd "$ROOT/packages/tla-ts" && bun run conformance:test262 language/expressions/addition) | tee "$OUT/test262-subset.txt" || true
fi

echo "RQ5 contract faults"
: > "$OUT/contracts.jsonl"
shards=1
if [ "$MODE" = "subset" ]; then
  shards=1
fi
(cd "$PAPER/study" && node contracts/study.ts "$OUT/contracts.jsonl" 0 "$shards")

if command -v z3 >/dev/null; then
  echo "RQ5 proofs"
  (
    cd "$PAPER/study"
    rm -f proofs.jsonl
    node prove.ts 0 1
    mv proofs.jsonl "$OUT/proofs.jsonl"
  )
  if [ "$MODE" = "full" ]; then
    (cd "$PAPER/study" && node prove-faults.ts "$OUT/proof-faults.jsonl" 0 1)
  else
    echo "subset: skipping the 369 npm proof faults"
  fi
else
  echo "z3 is not installed, so the proof runs were skipped" | tee "$OUT/proofs-skipped.txt"
fi

if [ -n "${SOLID_CHECKOUT:-}" ]; then
  echo "SolidJS harness"
  (cd "$PAPER" && node study/solid/run.ts "$SOLID_CHECKOUT") | tee "$OUT/solid.txt"
else
  echo "SOLID_CHECKOUT is unset, so the SolidJS harness was skipped" | tee "$OUT/solid-skipped.txt"
fi

echo "results are in $OUT"
echo "recorded paper numbers stay in packages/paper/study/data and packages/paper/generated.tex"
