#!/bin/bash
P=$PWD; V=$P/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7)
case ${PART:-a} in a|e) ;; *) exit 0;; esac
cd $P/bench/specs/grow; for k in $(seq 1 100); do for s in M A B; do for h in 1 2; do TLA_TS_SECOND_THREAD=$h timeout 60 $V -workers 1 -fp 0 -seed 1 -noTE -lncheck final -metadir $PWD/m$s$k$h $s.tla > out.txt 2> err.txt; echo "$s $h exit $? $(grep 'states generated, \|violated' out.txt | tail -2 | tr '\n' ' ')" >> ends.txt; rm -rf m$s$k$h; done; done; done
sort ends.txt | uniq -c | sed 's/^/PROF ENDS /'
