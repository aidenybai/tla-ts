VARIANTS="0bc9505 0bc9505,TLA_TS_SECOND_THREAD=0 0bc9505,TLA_TS_SECOND_THREAD=0,X_CHUNK_STATES=2048 0bc9505,TLA_TS_SECOND_THREAD=0,X_MAXIMUM_PENDING_CHUNKS=8 0bc9505,TLA_TS_SECOND_THREAD=0,X_CHUNK_STATES=128,X_MAXIMUM_PENDING_CHUNKS=8"
ROUNDS=5
MINUTES=14
JOBS_a="ps88/PS88:4:-lncheck:final n295/N295:4 m393/M393:4 narrow/W1:4 narrow/W4:4 narrow/W16:4 bench/MCbtree/MCbtree:4 bench/MCBakery/MCBakery:4"
JOBS_b="bench/FastPaxos/FastPaxos:4 bench/PaxosCommit/PaxosCommit:4 bench/Queue/Queue:4 bench/Philosophers/Philosophers:4 bench/Commit/Commit:4 bench/GameOfLife/GameOfLife:4 bench/EWD840/EWD840:4 bench/MCLamportMutex/MCLamportMutex:4"
TIMELINES_a=""
TIMELINES_b=""
PROFILES_a=""
PROFILES_b=""
