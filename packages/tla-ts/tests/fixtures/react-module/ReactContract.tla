---- MODULE ReactContract ----
EXTENDS React

VARIABLES queue, gaps
vars == <<queue, gaps>>

\* Each order and tie of the timeouts, with an idle one cut to keep the sums of times small.
ShortTimeouts == <<-1, 250, 5000, 10000, 20000>>
Gaps == {0, 100, 251, 3000, 4751, 9000, 20002}
Queues == UNION {[1..length -> 1..5] : length \in 0..3}

RECURSIVE Arrival(_)
Arrival(i) == IF i = 1 THEN 0 ELSE Arrival(i - 1) + gaps[i]
Expiration(i) == Arrival(i) + ShortTimeouts[queue[i]]

Init == queue \in Queues /\ gaps \in [1..3 -> Gaps]
Next == UNCHANGED vars

\* The scheduler's heap orders its tasks by expiration, and those that expire together by arrival.
IsFirst(i) ==
  \A other \in DOMAIN queue :
    \/ Expiration(i) < Expiration(other)
    \/ Expiration(i) = Expiration(other) /\ i <= other
MissesNoStart == \A i \in DOMAIN queue : IsFirst(i) => i \in ReactStartable(queue)

\* The arrivals that let a task start: all at once up to it, and a long time before the next.
Reaches(i) == \A j \in 2..Len(queue) : gaps[j] = IF j = i + 1 THEN 20002 ELSE 0
StartsAsContract == \A i \in ReactStartable(queue) : Reaches(i) => IsFirst(i)

WorksUnlessIdle == queue # <<>> => ReactWork(queue, {}) # {}
KeepsWithinInterruptions ==
  queue # <<>> => ReactOutside(queue, {"click"}, ReactMostInterruptions) = {}
====
