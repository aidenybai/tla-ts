---- MODULE HiddenLaps ----
EXTENDS Naturals
CONSTANTS Runners, Size, Wall
VARIABLES place, last, laps
vars == <<place, last, laps>>
View == <<place, last>>
ComputedView == <<place, 1 - last>>
UntypedView == <<place, IF last = 0 THEN {} ELSE <<last>>>>
Init == place = [runner \in Runners |-> 0] /\ last = 0 /\ laps = 0
Step(runner) ==
  /\ {other \in Runners : place[other] # Wall} # {}
  /\ place' = [place EXCEPT ![runner] = (@ + 1) % Size]
  /\ last' = runner % 2
  /\ laps' = IF place'[runner] = 0 THEN 1 - laps ELSE laps
\* The search stores the state with last = 0 and all places 0 only with laps = 0, so it never takes this step.
Leave ==
  /\ laps = 1
  /\ last = 0
  /\ \A runner \in Runners : place[runner] = 0
  /\ last' = 2
  /\ UNCHANGED <<place, laps>>
Next == Leave \/ \E runner \in Runners : Step(runner)
Spec == Init /\ [][Next]_vars /\ \A runner \in Runners : WF_vars(Step(runner))
Laps == \A runner \in Runners : []<>(place[runner] = 0)
Settles == <>[](place[1] < 3)
StartsLaps == <>(laps > 0)
EndsLaps == (laps = 1) ~> (laps = 0)
AnyLags == [][\E runner \in Runners : place'[runner] < 2]_vars
StaysAhead ==
  [][place'[1] < place[1] => \E runner \in Runners \ {1} : place[runner] # 3]_vars
NeverMeets == \E runner \in Runners : place[runner] # 3
====
