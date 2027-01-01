---- MODULE RecordSets ----
EXTENDS Naturals, FiniteSets
VARIABLE net
Peers == 0..3
To(peer) == {m \in net : m.to = peer}
Send(peer) == net' = net \cup {[from |-> peer, to |-> other, kind |-> 0] : other \in Peers \ {peer}}
Drop(peer) == net' = net \ To(peer)
Lose(peer) == net' = net \ {[from |-> other, to |-> peer, kind |-> 7] : other \in Peers}
Reply(peer) ==
  /\ To(peer) # {}
  /\ net' = {[from |-> peer, to |-> m.from, kind |-> 1] : m \in To(peer)} \cup (net \ To(peer))
Forward(peer) == net' = (net \ To(peer)) \cup {[m EXCEPT !.kind = 2] : m \in To(peer)}
Init == net = {}
Next == \E peer \in Peers : Send(peer) \/ Drop(peer) \/ Lose(peer) \/ Reply(peer) \/ Forward(peer)
Small == Cardinality(net) <= 7 /\ net \cup To(0) = net /\ (net \ To(1)) \cup To(1) = net
Bound == Cardinality(net) <= 4
====
