#!/bin/bash
V=$PWD/packages/tla-ts/tla-$(tr ' ' '\n' < bench/refs.txt | tail -1 | cut -c1-7)
case ${PART:-a} in a) python3 bench/memprobe.py $V 3 "small heap:BUN_JSC_forceRAMSize=268435456" "no conc jit:BUN_JSC_useConcurrentGC=0" "small eden:BUN_JSC_largeHeapSize=8388608,BUN_JSC_smallHeapRAMFraction=0.01" "purge:MIMALLOC_PURGE_DELAY=0" ;; e) W=4 python3 bench/memprobe.py $V 3 ;; *) exit 0;; esac
