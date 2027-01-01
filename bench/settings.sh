VARIANTS="6d07b46"
ROUNDS=3
MINUTES=22
JOBS_a="lg12/LG12:1"
JOBS_b="lg12/LG12:4"
JOBS_c="sv/CheckpointCoordination/MCCheckpointCoordination:1:-config:MCCheckpointCoordinationFailure.cfg sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg sv/paxos/Paxos_MC:1"
JOBS_d="bench/PaxosCommit/PaxosCommit:1 bench/MCBakery/MCBakery:1 h73/H73:1"
JOBS_e="h106/H106:1:-lncheck:final m393/M393:1 bench/FastPaxos/FastPaxos:1"
