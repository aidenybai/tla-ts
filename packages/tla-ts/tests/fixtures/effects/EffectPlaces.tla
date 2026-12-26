---- MODULE EffectPlaces ----
EXTENDS Naturals, Effect
VARIABLES x, y
vars == <<x, y>>
Act == Do(x, y)
Watch == Late(x, y) => Act
Init == x \in 0..2 /\ y = 0
Next == x' = (x + 1) % 5 /\ y' = (y + x) % 3
Spec == Init /\ [][Next]_vars
ActInit == Init /\ (x = 2 => Act)
ActNext == Next /\ Watch
ActBound == \E step \in {number \in 1..2 : Watch} : x' = (x + step) % 5 /\ y' = (y + x) % 3
Fair == Spec /\ WF_vars(Next)
ActFair == Spec /\ WF_vars(Next /\ Watch)
WatchFirst == (x = 2 /\ y = 0) => Act
WatchStart == x = 2 => Act
WatchStep == [][Watch]_vars
WatchLive == [](x = 0 => <>(x = 3 /\ Watch))
Reach == <>(x = 3)
Seen == IF Watch THEN vars ELSE <<x>>
NeverLate == ~(x = 3 /\ y = 2)
Shown == [x |-> x, act |-> Act]
Report == PrintT(TLCGet(1))
After == Do(0, 0) /\ Report
====
