#!/bin/bash
P=$PWD; V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7)
grep -m1 "model name" /proc/cpuinfo | sed 's/^/PROF CPU /'
cd $P/bench/specs/grow; for k in $(seq 1 150); do for h in 1 2; do TLA_TS_SECOND_THREAD=$h timeout 60 $V -workers 1 -fp 0 -seed 1 -noTE -lncheck final -metadir $PWD/m$k$h M.tla > out.txt 2> err.txt; echo "$h exit $?" >> ends.txt; if grep -q DBG err.txt && [ $(ls bad.* 2>/dev/null | wc -l) -lt 4 ]; then cp err.txt bad.$k.$h; fi; done; done
sort ends.txt | uniq -c | sed 's/^/PROF ENDS /'; for f in bad.*; do [ -f $f ] && { echo "== $f"; grep -v "^ \|Error\|::error" $f | head -60; } | cut -c1-400 | sed 's/^/PROF D /'; done; true
