#!/bin/bash
# perf-stall.sh: per 50 ms, how busy each native thread is, and what the busiest threads run, for the fastest and the slowest of 12 runs
P=$PWD; . bench/settings.sh; [ -n "$PERF" ] || exit 0
sudo apt-get install -y -q linux-tools-common linux-tools-$(uname -r) > /dev/null 2>&1 || sudo apt-get install -y -q linux-tools-azure > /dev/null 2>&1
sudo sysctl -q kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0; PF=$(ls /usr/lib/linux-tools/*/perf | tail -1)
V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7)
cat > /tmp/tl.py <<'Q'
import sys,collections
name=sys.argv[1]; rows=[]
for l in sys.stdin:
    p=l.split(None,4)
    try: rows.append((int(p[0]),float(p[1].rstrip(':')),p[2],(p[3]+' '+(p[4] if len(p)>4 else '')).strip()))
    except Exception: pass
if not rows: print('TL',name,'none'); sys.exit()
t0=min(r[1] for r in rows); t1=max(r[1] for r in rows); step=0.05; n=int((t1-t0)/step)+1
T=collections.defaultdict(lambda:[0]*n); W=collections.defaultdict(collections.Counter)
first=min(rows,key=lambda r:r[1])[0]
for tid,t,ip,sym in rows:
    b=int((t-t0)/step); T[tid][b]+=1
    if tid==first: W[b][sym if 'unknown' not in sym else 'u'+ip[:-2]]+=1
print(f'TL {name} {t1-t0:.3f} s, {len(rows)} samples')
tot=[0]*n
for tid,b in sorted(T.items(), key=lambda x:-sum(x[1])):
    for i,v in enumerate(b): tot[i]+=v
    if sum(b)>20: print('TL  ',str(tid).ljust(7),'*' if tid==first else ' ',str(sum(b)).rjust(5),' '.join(str(min(100,round(100*v/(1000*step)))).rjust(3) for v in b))
print('TL   total           ',' '.join(str(round(100*v/(1000*step))).rjust(3) for v in tot))
for b in range(n): print('TL     main',b,', '.join(f'{k[:46]} {v}' for k,v in W[b].most_common(4)))
Q
for job in $PERF; do IFS=: read -r path w <<< "$job"; s=$(basename $path); cd $P/bench/specs/$(dirname $path); A="-workers $w -fp 0 -seed 0 -noTE $s.tla"
  rm -f /tmp/times
  for round in 1 2 3 4 5 6 7 8 9 10 11 12; do
    b=$(date +%s%N); $PF record -q -e cpu-clock -F 1000 -o /tmp/p$round.data $V $A > /dev/null 2>&1; echo "$(( ($(date +%s%N) - b) / 1000000 )) $round" >> /tmp/times
  done
  sort -n /tmp/times | tr '\n' ',' | sed 's/^/TL times /'; echo
  for round in $(sort -n /tmp/times | sed -n '1p;$p' | cut -d' ' -f2); do $PF script -i /tmp/p$round.data -F tid,time,ip,sym 2> /dev/null | python3 /tmp/tl.py "$s.$w.round$round"; done
done
