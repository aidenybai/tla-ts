#!/usr/bin/env bash
# native.sh <commit>...: compare the native builds of these commits
set -uo pipefail
mkdir -p out
OUT="$PWD/out"
AOT="$PWD/packages/tla-ts/dist-aot"
SCRIPT=packages/tla-ts/scripts/build-aot.ts
build() {
  bun run --cwd packages/tla-ts build > "$OUT/dist-$1.txt" 2>&1 || tail -20 "$OUT/dist-$1.txt"
  rm -f "$OUT/units-$1.jsonl"; rm -rf "$OUT/../dist-$1"
  bun bench/runtimes.ts record "$OUT/units-$1.jsonl"
  "$BUN_CANARY" $SCRIPT --outfile "$AOT/$1/tla" --units "$OUT/units-$1.jsonl" > "$OUT/build-$1.txt" 2>&1
  echo "BUILD $1 $?"
  cp -r packages/tla-ts/dist "$OUT/../dist-$1"
}
NAMES=""
for commit in "$@"; do
  rm -rf packages/tla-ts/src packages/tla-ts/scripts packages/tla-ts/ecmascript packages/tla-ts/.scripts packages/tla-ts/dist
  git checkout -q "$commit" -- packages/tla-ts
  build "${commit:0:7}"
  test -x "$AOT/${commit:0:7}/tla" || { grep -h -m3 -iE "error" "$OUT/dist-${commit:0:7}.txt" "$OUT/build-${commit:0:7}.txt"; exit 1; }
  NAMES="$NAMES ${commit:0:7}"
done
LAST="${NAMES##* }"
cd bench/programs
for spec in "Commit.tla 1" "Commit.tla 4" "Philosophers.tla 1" "Philosophers.tla 4"; do
  set -- $spec
  for round in 1 2 3 4 5 6 7 8 9; do for name in node-$LAST $NAMES; do
    case $name in node-*) command="node ../../dist-${name#node-}/cli.js";; *) command="$AOT/$name/tla";; esac
    result=$(/usr/bin/time -f '%e s %M KB' $command -workers $2 $1 2>&1 | grep -aE 'distinct states found|actual fingerprints|KB$' | grep -v '^Progress' | tail -3 | tr '\n' ' ')
    echo "NATIVE $1 $2w $name $result"
  done; done
done
for name in $NAMES; do for spec in Commit Philosophers; do for workers in 1 4; do
  DIR="$OUT/prof-$name-$spec-$workers"; mkdir -p "$DIR"
  BUN_OPTIONS="--cpu-prof --cpu-prof-dir=$DIR" "$AOT/$name/tla" -workers $workers $spec.tla > /dev/null 2>&1; echo "PROF $name $spec $workers $?"
done; done; done
for spec in Commit Philosophers; do for workers in 1 4; do
  node --cpu-prof --cpu-prof-dir="$OUT/prof-node-$spec-$workers" ../../dist-$LAST/cli.js -workers $workers $spec.tla > /dev/null 2>&1; echo "PROF node $spec $workers $?"
done; done
