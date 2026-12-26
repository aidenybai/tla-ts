#!/usr/bin/env bash
set -uo pipefail
mkdir -p out; OUT="$PWD/out"; AOT="$PWD/packages/tla-ts/dist-aot"
rm -rf packages/tla-ts/src packages/tla-ts/scripts packages/tla-ts/dist
git checkout -q cbb922670012d2f709abeb6f8ab5b154ade78bb6 -- packages/tla-ts
bun run --cwd packages/tla-ts build > "$OUT/dist.txt" 2>&1 || tail "$OUT/dist.txt"
bun bench/runtimes.ts record "$OUT/units.jsonl"
"$BUN_CANARY" packages/tla-ts/scripts/build-aot.ts --outfile "$AOT/tla" --units "$OUT/units.jsonl" > "$OUT/build.txt" 2>&1; echo "BUILD $?"
sudo apt-get update -qq; sudo apt-get install -y -qq linux-tools-common "linux-tools-$(uname -r)" binutils > /dev/null 2>&1
sudo sysctl -q kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0
cd bench/programs
perf stat -e cycles,instructions,cache-misses,branch-misses,page-faults,task-clock "$AOT/tla" -workers 1 Commit.tla 2>&1 | tail -20
perf stat -e page-faults,task-clock node ../../packages/tla-ts/dist/cli.js -workers 1 Commit.tla 2>&1 | tail -10
for spec in Commit Philosophers; do
  perf record -q -F 5000 -e cpu-clock -o "$OUT/$spec.data" "$AOT/tla" -workers 1 $spec.tla > /dev/null 2>&1
  echo "== $spec"; perf report -i "$OUT/$spec.data" --stdio --sort dso,symbol 2>/dev/null | grep -v '^#' | grep -v '^$' | head -25 | cut -c1-150
  perf script -i "$OUT/$spec.data" -F ip,sym,dso 2>/dev/null | awk '{print $1}' | sort | uniq -c | sort -rn > "$OUT/$spec.ips"
done
nm -n "$AOT/tla" 2>/dev/null | wc -l; readelf -lW "$AOT/tla" | grep LOAD
python3 - "$OUT" "$AOT/tla" <<'P'
import sys,subprocess,re
out,exe=sys.argv[1:]
segs=[(int(m[2],16),int(m[3],16),int(m[1],16)) for m in re.finditer(r'LOAD\s+0x(\w+)\s+0x(\w+)\s+0x\w+\s+0x(\w+)',subprocess.run(['readelf','-lW',exe],capture_output=True,text=True).stdout)]
for spec in ('Commit','Philosophers'):
    ips=[(int(l.split()[1],16),int(l.split()[0])) for l in open(f'{out}/{spec}.ips')]
    base=0
    if not any(a<=ips[0][0]<a+n for a,n,_ in segs): base=0x555555554000 if False else (ips[0][0]>>40<<40)
    buckets={}
    for ip,c in ips: buckets[ip>>12]=buckets.get(ip>>12,0)+c
    print('PAGES',spec,[(hex(k<<12),v) for k,v in sorted(buckets.items(),key=lambda x:-x[1])[:12]])
P
