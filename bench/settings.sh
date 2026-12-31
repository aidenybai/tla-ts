VARIANTS="44bc229"
ROUNDS=7
MINUTES=15
JOBS_a="test46/test46:1:-simulate:num=3000 test46/test46:4:-simulate:num=3000"
JOBS_b="test46/test46:1:-deadlock:-simulate:num=3000 test46/test46:4:-deadlock:-simulate:num=3000"
JOBS_c="h106/H106:1:-lncheck:final h106/H106:4:-lncheck:final"
JOBS_d="h73/H73:1 h73/H73:4 m393/M393:1 m393/M393:4"
JOBS_e="bench/FastPaxos/FastPaxos:1 bench/FastPaxos/FastPaxos:4 bench/MCBakery/MCBakery:1 bench/EWD840/EWD840:1"
JOBS_f="narrow/W1:1 narrow/W4:1 narrow/W4:4 bench/Commit/Commit:1"
JOBS_g="h73/H73:1 m393/M393:1"
JOBS_h="bench/MCbtree/MCbtree:1 bench/MCLamportMutex/MCLamportMutex:4"
