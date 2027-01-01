VARIANTS="51c8132 51c8132,TLA_TS_SECOND_THREAD=0"
ROUNDS=7
MINUTES=20
JOBS_a="bench/MCBakery/MCBakery:1 bench/MCBakery/MCBakery:4 bench/MCLamportMutex/MCLamportMutex:4"
JOBS_b="bench/EWD840/EWD840:1 bench/EWD840/EWD840:4 bench/GameOfLife/GameOfLife:1 bench/GameOfLife/GameOfLife:4 bench/FastPaxos/FastPaxos:1 bench/FastPaxos/FastPaxos:4"
JOBS_c="h73/H73:1 h73/H73:4 h106/H106:1:-lncheck:final ps88/PS88:1 ps88/PS88:4"
JOBS_d="m393/M393:1 m393/M393:4 n295/N295:1 n295/N295:4 bench/MCbtree/MCbtree:1 bench/MCbtree/MCbtree:4"
JOBS_e="sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg sv/SlushProtocol/Slush:4:-config:SlushSmall.cfg bench/Commit/Commit:1 bench/Commit/Commit:1 sv/paxos/Paxos_MC:1 sv/paxos/Paxos_MC:4 bench/PaxosCommit/PaxosCommit:1 bench/PaxosCommit/PaxosCommit:4"
