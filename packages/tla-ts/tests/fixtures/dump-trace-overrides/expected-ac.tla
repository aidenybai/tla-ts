---- MODULE ac ----
EXTENDS Spec

_length == 1

_next(_idx) ==
\/ 1 = _idx /\ Next

_actionConstraint ==
_next(LET T == INSTANCE TLC IN T!TLCGet("level"))

====