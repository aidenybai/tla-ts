#!/bin/bash
# perf.sh: counters of the last variant and of Node on one spec, also with huge pages
P=$PWD; . bench/settings.sh; [ -n "$PERF" ] || exit 0
sudo apt-get install -y -q linux-tools-common linux-tools-$(uname -r) > /dev/null 2>&1 || sudo apt-get install -y -q linux-tools-azure > /dev/null 2>&1
sudo sysctl -q kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0; PF=$(ls /usr/lib/linux-tools/*/perf | tail -1)
grep -m1 "model name" /proc/cpuinfo; cat /sys/kernel/mm/transparent_hugepage/enabled
V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7); N="node $P/packages/tla-ts/dist-main/cli.js"; ls $P/packages/tla-ts/dist-main | grep -m3 cli
for thp in madvise always; do echo $thp | sudo tee /sys/kernel/mm/transparent_hugepage/enabled > /dev/null
for job in $PERF; do IFS=: read -r path w e1 e2 <<< "$job"; s=$(basename $path); cd $P/bench/specs/$(dirname $path); A="-workers $w -fp 0 -seed 0 -noTE $e1 $e2 $s.tla"
  for who in node native; do [ $who = node ] && X="$N" || X="$V"
    for i in 1 2 3 4 5; do a=$(date +%s%N); $X $A > /dev/null 2>&1; b=$(date +%s%N); echo $(((b-a)/1000000)); done | sort -n | awk -v n="$thp $s.$w $who" 'NR==3{print n, "median ms", $1}'
    for ev in instructions:u,cycles:u,L1-icache-load-misses:u,iTLB-load-misses:u,dTLB-load-misses:u,L1-dcache-load-misses:u topdown-retiring:u,topdown-bad-spec:u,topdown-fe-bound:u,topdown-be-bound:u,slots:u page-faults,context-switches,instructions:k,cycles:k; do
      $PF stat -x, -e $ev $X $A 2>&1 > /dev/null | awk -F, -v n="$thp $s.$w $who" '$3 ~ /[a-z]/ {printf "%s %s %s\n", n, $3, $1}'
    done
  done
done; done
