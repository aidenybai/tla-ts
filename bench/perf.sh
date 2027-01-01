#!/bin/bash
# perf-crash.sh: loops the growing spec to find rare crashes; parts a-d new code on Node, e-f new native, g-h the checkpoint on Node
P=$PWD; V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7); C="node --report-on-fatalerror --report-uncaught-exception $P/packages/tla-ts/dist/cli.js"
case $PART in
  e|f) C=$V;;
  g|h) git fetch -q --depth 1 origin 49fd26037e71e22255a941861d36f5f5b150ce1a && git checkout -q 49fd26037e71e22255a941861d36f5f5b150ce1a -- packages/tla-ts/src && bun run --cwd packages/tla-ts build > build.txt 2>&1 || { tail -5 build.txt; echo "PROF checkpoint build failed"; exit 1; };;
esac
cd $P/bench/specs/grow; timeout 1500 python3 loop.py 400 3 $C 2>&1 | sed 's/^/PROF '$PART' /'
ls $P/bench/specs/grow/report* 2>/dev/null | head -2 | while read -r f; do python3 - "$f" <<'Q'
import json,sys
r=json.load(open(sys.argv[1])); print('PROF REPORT',r['header']['event'],r['header']['trigger'])
for l in (r.get('javascriptStack',{}).get('stack') or [])[:8]: print('PROF  js',l)
for l in r.get('nativeStack',[])[:25]: print('PROF  nat',l.get('symbol'))
Q
done
