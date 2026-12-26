#!/usr/bin/env bash
NATIVE="$PWD/packages/tla-ts/dist-aot/tla"; CLI="$PWD/packages/tla-ts/dist/cli.js"; B="$PWD/packages/tla-ts/benchmarks"
bun bench/runtimes.ts record /dev/null > /dev/null 2>&1
P="$PWD/bench/programs"
run() {
  local label=$1 dir=$2; shift 2
  local result=$(cd "$dir" && /usr/bin/time -f '%e s %M KB' timeout 200 "$@" 2>&1 | grep -aE 'distinct states found|KB$|rror' | grep -v '^Progress' | tail -2 | tr '\n' ' ')
  echo "RESULT $label $result"
}
for mode in on off; do
  rm -f "$P/ran.jsonl"
  if [ $mode = off ]; then export TLA_TS_NO_CODEGEN=1; fi
  for spec in "$B/commit Commit.tla" "$P pair.ts"; do set -- $spec
    (cd "$1" && TLA_TS_RECORD_UNITS="$P/ran.jsonl" timeout 300 "$NATIVE" -workers 1 "$2" > /dev/null 2>&1; echo "RESULT aa-units codegen=$mode $2 exit $? units $(cat "$P/ran.jsonl" 2>/dev/null | wc -l)")
  done
  unset TLA_TS_NO_CODEGEN
done
for round in 1 2 3; do
  while read -r name dir args; do
    run "$name node" "$dir" node "$CLI" $args
    run "$name native-new-function" "$dir" "$NATIVE" $args
    run "$name native-closures" "$dir" env TLA_TS_NO_CODEGEN=1 "$NATIVE" $args
    run "$name node-closures" "$dir" env TLA_TS_NO_CODEGEN=1 node "$CLI" $args
  done <<LIST
tiny $P -workers 1 Tiny.tla
queue $B/queue -workers 1 Queue.tla
commit $B/commit -workers 1 Commit.tla
philosophers $B/philosophers -workers 1 Philosophers.tla
philosophers-4w $B/philosophers -workers 4 Philosophers.tla
typescript-201 $P -workers 1 counter.ts
typescript-63k $P -workers 1 pair.ts
LIST
done
