(*---
description: A POSTCONDITION name that is with arguments is only looked up when the postcondition is checked. After a liveness violation, LiveWorker#printTrace leaks the error as an unexpected exception and TLC exits 1 without its closing lines, where after a safety violation Worker#doPostCondition drops it.
ref: tlc2/tool/liveness/LiveWorker.java#printTrace
features:
  - tlc-bug
outcome: tlc-error
config: |
  SPECIFICATION Spec
  PROPERTY Live
  POSTCONDITION A
correct:
  all:
    exit: 13
    transcript: |-
      2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
      2190:0 Finished computing initial states: 1 distinct state generated at <date>.
      2192:0 Checking temporal properties for the complete state space with 3 total distinct states at (<date>)
      2116:1 Temporal property Live was violated.
      2264:1 The following behavior constitutes a counter-example:
      2217:4 1: <Initial predicate>
      x = 0
      2217:4 2: <Next line 35, col 10 to line 35, col 28 of module postcondition_after_liveness>
      x = 1
      2217:4 3: <Next line 35, col 10 to line 35, col 28 of module postcondition_after_liveness>
      x = 2
      2218:4 4: Stuttering
      2267:0 Finished checking temporal properties in <time> at <date>
      2199:0 4 states generated, 3 distinct states found, 0 states left on queue.
      2194:0 The depth of the complete state graph search is 3.
---*)
---- MODULE postcondition_after_liveness ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == (x < 2 /\ x' = x + 1) \/ (x = 2 /\ UNCHANGED x)
Spec == Init /\ [][Next]_x
Live == <>(x = 5)
A(p) == x = p
====

(*--- recorded
all:
  exit: 1
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 1 branches.
    2190:0 Finished computing initial states: 1 distinct state generated at <date>.
    2192:0 Checking temporal properties for the complete state space with 3 total distinct states at (<date>)
    2116:1 Temporal property Live was violated.
    2264:1 The following behavior constitutes a counter-example:
    2217:4 1: <Initial predicate>
    x = 0
    2217:4 2: <Next line 35, col 10 to line 35, col 28 of module postcondition_after_liveness>
    x = 1
    2217:4 3: <Next line 35, col 10 to line 35, col 28 of module postcondition_after_liveness>
    x = 2
    2218:4 4: Stuttering
    1000:1 TLC threw an unexpected exception.
    This was probably caused by an error in the spec or model.
    See the User Output or TLC Console for clues to what happened.
    The exception was a java.lang.RuntimeException
    :
    2228:0 TLC requires post condition not to take any argument, but one was given: A
---*)
