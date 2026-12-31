VARIANTS="b466e36"
ROUNDS=5
MINUTES=25
JOBS_a="ps88/PS88:4 ps88/PS88:1 bench/Queue/Queue:4 bench/Queue/Queue:1 lg12/LG12:1 sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg"
JOBS_b="bench/MCLamportMutex/MCLamportMutex:4 bench/MCLamportMutex/MCLamportMutex:1 h73/H73:4 h73/H73:1 sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg"
JOBS_c="n295/N295:4 n295/N295:1 bench/Commit/Commit:4 bench/Commit/Commit:1 narrow/W1:1 sv/SingleLog/MDBLinearizability:1 sv/SingleLog/MDBLinearizability:4"
JOBS_d="m393/M393:4 m393/M393:1 bench/Philosophers/Philosophers:4 bench/Philosophers/Philosophers:1 narrow/W4:4 narrow/W4:1 sv/paxos/Paxos_MC:1 sv/paxos/Paxos_MC:4"
JOBS_e="bench/FastPaxos/FastPaxos:4 bench/FastPaxos/FastPaxos:1 bench/PaxosCommit/PaxosCommit:4 bench/PaxosCommit/PaxosCommit:1 sv/SlushProtocol/Slush:4:-config:SlushSmall.cfg"
JOBS_f="bench/GameOfLife/GameOfLife:4 bench/GameOfLife/GameOfLife:1 bench/EWD840/EWD840:4 bench/EWD840/EWD840:1 test46/test46:1:-deadlock:-simulate:num=300:-aril:0 sv/SingleLog/MDBLinearizability:1 sv/SingleLog/MDBLinearizability:4"
JOBS_g="bench/MCBakery/MCBakery:4 bench/MCBakery/MCBakery:1 bench/MCbtree/MCbtree:4 bench/MCbtree/MCbtree:1 sv/paxos/Paxos_MC:1 sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg"
JOBS_h="h106/H106:4:-lncheck:final h106/H106:1:-lncheck:final lg12/LG12:4 lg12/LG12:1 sv/StaleViewShrink/StaleShrink:1:-config:StaleShrinkV6Wait2x.cfg sv/StaleViewShrink/StaleShrink:4:-config:StaleShrinkV6Wait2x.cfg"
