#!/bin/bash
# perf-clk.sh: where the last variant and Node spend CPU time, sampled by the clock so that it works on every machine
P=$PWD; . bench/settings.sh; [ -n "$PERF" ] || exit 0
sudo apt-get install -y -q linux-tools-common linux-tools-$(uname -r) > /dev/null 2>&1 || sudo apt-get install -y -q linux-tools-azure > /dev/null 2>&1
sudo sysctl -q kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0; PF=$(ls /usr/lib/linux-tools/*/perf | tail -1); export PERF_BUILDID_DIR=/tmp/none
O=$P/perf-out; mkdir -p $O; lscpu > $O/cpu.txt; grep "Model name" $O/cpu.txt
V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7); gzip -1 -c $V > $O/exe.gz
for job in $PERF; do IFS=: read -r path w e1 e2 <<< "$job"; s=$(basename $path); cd $P/bench/specs/$(dirname $path); A="-workers $w -fp 0 -seed 0 -noTE $e1 $e2 $s.tla"
  for i in 1 2 3 4 5; do
    $PF record -q -e cpu-clock -F 2000 -o /tmp/n$i.data setarch -R $V $A > /dev/null 2>&1
    $PF script -i /tmp/n$i.data -F ip 2>/dev/null | tr -d ' ' >> /tmp/ips
    $PF record -q -e cpu-clock -F 2000 -o /tmp/j$i.data node --perf-basic-prof $P/packages/tla-ts/dist-main/cli.js $A > /dev/null 2>&1
    $PF script -i /tmp/j$i.data -F ip,sym 2>/dev/null | sed -E 's/^ *[0-9a-f]+ //' >> /tmp/syms
  done
  sort /tmp/ips | uniq -c | gzip > $O/$s.$w.cycles.gz; sort /tmp/syms | uniq -c | sort -rn > $O/$s.$w.node.txt; rm -f /tmp/ips /tmp/syms
  echo "$s.$w native $(zcat $O/$s.$w.cycles.gz | awk '{t+=$1} END {print t}') node $(awk '{t+=$1} END {print t}' $O/$s.$w.node.txt)"
  $PF stat -e cycles:u,instructions:u,cache-misses:u $V $A 2>&1 > /dev/null | grep -E "cycles|instr|misses"
done
