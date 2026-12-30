VARIANTS="0f716f1 43fa2e2"
ROUNDS=5
MINUTES=18
JOBS_a="ps88/PS88:4:-lncheck:final bench/MCLamportMutex/MCLamportMutex:4 narrow/W4:4"
JOBS_b="ps88/PS88:2:-lncheck:final ps88/PS88:3:-lncheck:final narrow/W16:4 narrow/W4:1"
JOBS_c="$JOBS_a"
JOBS_d="$JOBS_a"
