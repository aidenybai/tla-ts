---- MODULE PendingRequests ----
EXTENDS Naturals
CONSTANTS NIL, Keys, Vals
VARIABLES op, req, ret, store, seen
Init ==
  /\ op = "idle"
  /\ req = NIL
  /\ ret = NIL
  /\ store = [k \in Keys |-> NIL]
  /\ seen = {req}
GetReq(k) ==
  /\ op = "idle"
  /\ op' = "get"
  /\ req' = <<k>>
  /\ seen' = seen \cup {req'}
  /\ UNCHANGED <<ret, store>>
PutReq(k, v) ==
  /\ op = "idle"
  /\ op' = "put"
  /\ req' = <<k, v>>
  /\ seen' = seen \cup {req'}
  /\ UNCHANGED <<ret, store>>
DoGet ==
  /\ op = "get"
  /\ op' = "idle"
  /\ ret' = store[req[1]]
  /\ UNCHANGED <<req, store, seen>>
DoPut ==
  /\ op = "put"
  /\ op' = "idle"
  /\ store' = [store EXCEPT ![req[1]] = req[2]]
  /\ ret' = IF req = <<1, CHOOSE v \in Vals : TRUE>> THEN "first" ELSE "ok"
  /\ UNCHANGED <<req, seen>>
Next == \/ \E k \in Keys : GetReq(k) \/ \E v \in Vals : PutReq(k, v)
        \/ DoGet
        \/ DoPut
====
