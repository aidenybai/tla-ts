VARIANTS="af7e3db 2bbfcac"
ROUNDS=5
MINUTES=15
JOBS_a="test46/test46:1:-deadlock:-simulate:num=300:-aril:0"
JOBS_b="test46/test46:1:-deadlock:-simulate:num=300:-aril:0"
JOBS_c="sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg ps88/PS88:1 narrow/W4:1 narrow/W1:1"
JOBS_d="sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg ps88/PS88:1 narrow/W4:1 narrow/W1:1"
JOBS_e="bench/Queue/Queue:1 bench/GameOfLife/GameOfLife:1 bench/PaxosCommit/PaxosCommit:1 bench/Commit/Commit:1 bench/Philosophers/Philosophers:1"
JOBS_f="bench/MCbtree/MCbtree:1 bench/FastPaxos/FastPaxos:1 bench/MCBakery/MCBakery:1 bench/MCLamportMutex/MCLamportMutex:1"
JOBS_g="sv/CheckpointCoordination/MCCheckpointCoordination:1:-config:MCCheckpointCoordinationFailure.cfg sv/Disruptor/MCDisruptor_MPMC:1"
JOBS_h="n295/N295:1 m393/M393:1"
PROFILES_a="test46/test46:1:-deadlock:-simulate:num=300:-aril:0"
