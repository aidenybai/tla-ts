---- MODULE Search ----
VARIABLES query, pending, shown

Init == query = "" /\ pending = {} /\ shown = ""

Type(text) ==
  /\ query' = text
  /\ pending' = pending \union {text}
  /\ UNCHANGED shown

Respond(text) ==
  /\ text \in pending
  /\ shown' = text
  /\ pending' = pending \ {text}
  /\ UNCHANGED query

Next == \E text \in {"a", "ab"} : Type(text) \/ Respond(text)

ShowsLatest == pending = {} => shown = query
====
