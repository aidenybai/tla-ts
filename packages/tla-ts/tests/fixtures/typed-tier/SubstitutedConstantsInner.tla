---- MODULE SubstitutedConstantsInner ----
EXTENDS Integers
CONSTANTS Proc, Boxes
VARIABLES clock, inTransit
TypeOK == inTransit \subseteq Boxes /\ clock \in [Proc -> 0..2]
====
