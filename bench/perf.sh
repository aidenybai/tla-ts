#!/bin/bash
# perf.sh: counters and hot code of node and the last variant
P=$PWD; . bench/settings.sh; [ -n "$PERF" ] || exit 0
sudo apt-get install -y -q linux-tools-common linux-tools-$(uname -r) binutils > /dev/null 2>&1 || sudo apt-get install -y -q linux-tools-azure > /dev/null 2>&1
sudo sysctl -q kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0; PF=$(ls /usr/lib/linux-tools/*/perf | tail -1); echo "perf $PF"
lscpu | grep -E "Model name|Thread|Core|L1d|L2|L3|MHz"
V=$(ls -t packages/tla-ts/tla-* | head -1); V=$P/packages/tla-ts/tla-$(cut -d' ' -f1 <<< "$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7)"); echo "exe $V"
for job in $PERF; do IFS=: read -r path w e1 e2 <<< "$job"; cd $P/bench/specs/$(dirname $path); s=$(basename $path).tla; A="-workers $w -fp 0 -seed 0 -noTE $e1 $e2 $s"
  for c in "node $P/packages/tla-ts/dist-main/cli.js" "$V"; do echo "== $path w$w ${c##*/}"
    for ev in task-clock,page-faults,context-switches,cpu-migrations,user_time,system_time cycles:u,instructions:u,branches:u,branch-misses:u cache-misses:u,L1-dcache-load-misses:u,L1-icache-load-misses:u,dTLB-load-misses:u,iTLB-load-misses:u; do $PF stat -e $ev $c $A 2>&1 >/dev/null | grep -E "^ +[0-9<]" ; done
    $PF record -q -e cpu-clock -F 1999 -o /tmp/p.data $c $A > /dev/null 2>&1
    $PF report -i /tmp/p.data --stdio --sort dso 2>/dev/null | grep -E "^ +[0-9]" | head -8
    $PF report -i /tmp/p.data --stdio --sort sym 2>/dev/null | grep -E "^ +[0-9]" | head -40
  done
  $PF script -i /tmp/p.data -F ip,dso 2>/dev/null > /tmp/ips.txt
  python3 $P/bench/hot.py /tmp/ips.txt $V
done
