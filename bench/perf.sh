#!/bin/bash
# perf.sh: records where the last variant spends cycles and misses the cache; leaves everything in perf-out
P=$PWD; . bench/settings.sh; [ -n "$PERF" ] || exit 0
sudo apt-get install -y -q linux-tools-common linux-tools-$(uname -r) > /dev/null 2>&1 || sudo apt-get install -y -q linux-tools-azure > /dev/null 2>&1
sudo sysctl -q kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0; PF=$(ls /usr/lib/linux-tools/*/perf | tail -1)
mkdir -p $P/perf-out; lscpu > $P/perf-out/cpu.txt; grep "Model name" $P/perf-out/cpu.txt
V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7); gzip -1 -c $V > $P/perf-out/exe.gz
grep -q Intel $P/perf-out/cpu.txt || { rm -r $P/perf-out; exit 0; }
for job in $PERF; do IFS=: read -r path w e1 e2 <<< "$job"; s=$(basename $path); cd $P/bench/specs/$(dirname $path); A="-workers $w -fp 0 -seed 0 -noTE $e1 $e2 $s.tla"
  for ev in cycles:u L1-dcache-load-misses:u mem_load_l3_hit_retired.xsnp_fwd:u mem_load_l3_hit_retired.xsnp_hitm:u ls_any_fills_from_sys.local_ccx:u branch-misses:u; do
    $PF record -q -e $ev -F 4999 -o /tmp/p.data setarch -R $V $A > /dev/null 2>&1 || continue
    $PF script -i /tmp/p.data -F ip 2>/dev/null | tr -d ' ' | sort | uniq -c | gzip > $P/perf-out/$s.$w.${ev%:u}.gz
    $PF script -i /tmp/p.data --show-mmap-events -F comm,ip 2>/dev/null | grep -m6 "tla-" > $P/perf-out/$s.$w.maps
    echo "$s $ev $(zcat $P/perf-out/$s.$w.${ev%:u}.gz | awk '{t+=$1} END {print t}')"
  done
done
