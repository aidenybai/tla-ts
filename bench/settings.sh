VARIANTS="8eb2c1e 8eb2c1e,XC=18 8eb2c1e,XC=40 8eb2c1e,XC=40,XG=1e9"
ROUNDS=11
MINUTES=30
JOBS_a="m393/M393:1 bench/MCBakery/MCBakery:1"
JOBS_b="bench/MCBakery/MCBakery:1 n295/N295:1 m393/M393:1"
JOBS_c="bench/MCbtree/MCbtree:1 sv/SlushProtocol/Slush:1:-config:SlushSmall.cfg m393/M393:1"
JOBS_d="bench/MCBakery/MCBakery:4 bench/MCbtree/MCbtree:4 h106/H106:1:-lncheck:final bench/PaxosCommit/PaxosCommit:1"
