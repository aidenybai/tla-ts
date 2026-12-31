VARIANTS="0a6573b"
ROUNDS=7
MINUTES=25
JOBS_a="sv/paxos/Paxos_MC:1 sv/paxos/Paxos_MC:4 sv/SingleLog/MDBLinearizability:1 sv/SingleLog/MDBLinearizability:4 narrow/W4:1 narrow/W4:4"
JOBS_b="h106/H106:1:-lncheck:final h106/H106:4:-lncheck:final"
JOBS_c="h73/H73:1:-lncheck:final h73/H73:4:-lncheck:final sv/paxos/Paxos_MC:1"
JOBS_d="sv/StaleViewShrink/StaleShrink:1:-config:StaleShrinkV6Wait2x.cfg sv/StaleViewShrink/StaleShrink:4:-config:StaleShrinkV6Wait2x.cfg narrow/W4:1 narrow/W4:4 narrow/W1:1 sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg sv/SlushProtocol/Slush:4:-config:SlushSmall.cfg"
JOBS_e="h106/H106:1:-lncheck:final h106/H106:4:-lncheck:final"
JOBS_f="ps88/PS88:1 ps88/PS88:4 m393/M393:1 m393/M393:4 n295/N295:1 n295/N295:4"
JOBS_g="bench/EWD840/EWD840:1 bench/EWD840/EWD840:4 bench/FastPaxos/FastPaxos:1 bench/FastPaxos/FastPaxos:4 bench/MCBakery/MCBakery:1 bench/MCBakery/MCBakery:4"
JOBS_h="sv/CheckpointCoordination/MCCheckpointCoordination:1:-config:MCCheckpointCoordinationFailure.cfg sv/CheckpointCoordination/MCCheckpointCoordination:4:-config:MCCheckpointCoordinationFailure.cfg sv/Disruptor/MCDisruptor_MPMC:1 sv/Disruptor/MCDisruptor_MPMC:4 test46/test46:1:-deadlock:-simulate:num=300:-aril:0"
