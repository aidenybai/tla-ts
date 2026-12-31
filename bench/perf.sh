#!/bin/bash
# perf-tl.sh: how busy each thread of native and of Node is over time
P=$PWD; . bench/settings.sh; [ -n "$PERF" ] || exit 0
sudo apt-get install -y -q linux-tools-common linux-tools-$(uname -r) > /dev/null 2>&1 || sudo apt-get install -y -q linux-tools-azure > /dev/null 2>&1
sudo sysctl -q kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0; PF=$(ls /usr/lib/linux-tools/*/perf | tail -1)
V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7); N="node $P/packages/tla-ts/dist-main/cli.js"
cat > /tmp/tl.py <<'Q'
import sys,collections
name=sys.argv[1]; rows=[]
for l in sys.stdin:
    p=l.split()
    try: rows.append((int(p[-3]),float(p[-2].rstrip(':')),p[-1]))
    except Exception: pass
if not rows: print('TL',name,'none'); sys.exit()
t0=min(r[1] for r in rows); t1=max(r[1] for r in rows); step=0.05; n=int((t1-t0)/step)+1
T=collections.defaultdict(lambda:[0]*n)
for tid,t,_ in rows: T[tid][int((t-t0)/step)]+=1
print(f'TL {name} {t1-t0:.3f} s, {len(rows)} samples')
tot=[0]*n
for tid,b in sorted(T.items(), key=lambda x:-sum(x[1])):
    for i,v in enumerate(b): tot[i]+=v
    if sum(b)>20: print('TL  ',str(tid).ljust(7),str(sum(b)).rjust(5),' '.join(str(min(100,round(100*v/(1000*step)))).rjust(3) for v in b))
print('TL   total         ',' '.join(str(round(100*v/(1000*step))).rjust(3) for v in tot))
Q
for job in $PERF; do IFS=: read -r path w <<< "$job"; s=$(basename $path); cd $P/bench/specs/$(dirname $path); A="-workers $w -fp 0 -seed 0 -noTE $s.tla"
  for round in 1 2 3 4 5 6 7 8; do for who in native; do [ $who = node ] && X="$N" || X="$V"
    $PF record -q -e cpu-clock -F 1000 -o /tmp/p.data $X $A > /dev/null 2>&1; $PF script -i /tmp/p.data -F tid,time,event 2> /dev/null | python3 /tmp/tl.py "$s.$w.$who"
  done; done
done
