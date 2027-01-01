VARIANTS="2b6a3d8"
ROUNDS=7
MINUTES=24
JOBS_a="lg12/LG12:1"
JOBS_b="lg12/LG12:4"
JOBS_c="h106/H106:1:-lncheck:final h106/H106:4:-lncheck:final h73/H73:1 h73/H73:4"
JOBS_d="bench/PaxosCommit/PaxosCommit:1 bench/PaxosCommit/PaxosCommit:4 bench/MCLamportMutex/MCLamportMutex:1 bench/MCLamportMutex/MCLamportMutex:4"
JOBS_e="ps88/PS88:1 ps88/PS88:4 n295/N295:1 n295/N295:4 m393/M393:1 m393/M393:4"
JOBS_f="sv/SingleLog/MDBLinearizability:1 sv/SingleLog/MDBLinearizability:4 sv/paxos/Paxos_MC:1 sv/paxos/Paxos_MC:4 sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg sv/SlushProtocol/Slush:4:-config:SlushSmall.cfg sv/StaleViewShrink/StaleShrink:1:-config:StaleShrinkV6Wait2x.cfg sv/StaleViewShrink/StaleShrink:4:-config:StaleShrinkV6Wait2x.cfg sv/Disruptor/MCDisruptor_MPMC:1 sv/Disruptor/MCDisruptor_MPMC:4 sv/CheckpointCoordination/MCCheckpointCoordination:1:-config:MCCheckpointCoordinationFailure.cfg sv/CheckpointCoordination/MCCheckpointCoordination:4:-config:MCCheckpointCoordinationFailure.cfg"
JOBS_g="bench/Queue/Queue:1 bench/Queue/Queue:4 bench/Commit/Commit:1 bench/Commit/Commit:4 bench/Philosophers/Philosophers:1 bench/Philosophers/Philosophers:4 bench/GameOfLife/GameOfLife:1 bench/GameOfLife/GameOfLife:4 bench/EWD840/EWD840:1 bench/EWD840/EWD840:4 bench/FastPaxos/FastPaxos:1 bench/FastPaxos/FastPaxos:4 bench/MCBakery/MCBakery:1 bench/MCBakery/MCBakery:4 bench/MCbtree/MCbtree:1 bench/MCbtree/MCbtree:4"
JOBS_h="narrow/W1:1 narrow/W1:4 narrow/W4:1 narrow/W4:4 test46/test46:1:-deadlock:-simulate:num=300:-aril:0"
