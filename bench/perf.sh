#!/bin/bash
# perf-prof.sh: self time by function of native with and without its helper (main thread) and of Node
P=$PWD; . bench/settings.sh; J=PERF_$PART; [ -n "${!J}" ] || exit 0
V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7)
cat > /tmp/top.py <<'Q'
import json,sys,glob,os,collections
f=max(glob.glob(sys.argv[2]+'/*.cpuprofile'),key=os.path.getsize); q=json.load(open(f)); ids={n['id']:n for n in q['nodes']}; X=collections.Counter(); L=collections.defaultdict(collections.Counter); T=0
for i,d in zip(q['samples'],q['timeDeltas']):
    c=ids[i]['callFrame']; k=(c['functionName'] or 'anon')+' '+c['url'].split('/')[-1]+':'+str(c['lineNumber']+1); X[k]+=d; T+=d
for n in q['nodes']:
    c=n['callFrame']; k=(c['functionName'] or 'anon')+' '+c['url'].split('/')[-1]+':'+str(c['lineNumber']+1)
    for p in n.get('positionTicks',[]): L[k][p['line']]+=p['ticks']
print('PROF',sys.argv[1],round(T/1e6,2),'s')
for k,v in X.most_common(42):
    t=sum(L[k].values()) or 1; print(f'PROF   {v/1e3:8.0f} ms {100*v/T:5.1f}% {k}  ',' '.join(f'{l}:{100*x/t:.0f}' for l,x in L[k].most_common(4)))
Q
for path in ${!J}; do s=$(basename $path); cd $P/bench/specs/$(dirname $path); A="-workers 1 -fp 0 -seed 0 -noTE -lncheck final $s.tla"
  for h in 0 1; do rm -rf /tmp/pr; TLA_TS_SECOND_THREAD=$h BUN_OPTIONS="--cpu-prof --cpu-prof-dir=/tmp/pr" $V $A > /dev/null 2>&1; python3 /tmp/top.py "$s helpers=$h" /tmp/pr; done
  rm -rf /tmp/pr; node --cpu-prof --cpu-prof-dir=/tmp/pr $P/packages/tla-ts/dist-main/cli.js $A > /dev/null 2>&1; python3 /tmp/top.py "$s node" /tmp/pr
done
