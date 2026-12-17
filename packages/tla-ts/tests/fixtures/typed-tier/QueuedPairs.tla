---- MODULE QueuedPairs ----
EXTENDS Naturals, Sequences
VARIABLES queue, total
IsRead(entry) == entry[1] = "read"
ToSet(s) == {s[i] : i \in DOMAIN s}
Readers == {entry[2] : entry \in ToSet(SelectSeq(queue, IsRead))}
Init == /\ queue = <<>>
        /\ total = 0
Request(actor, kind) == /\ actor \notin Readers
                        /\ Len(queue) < 3
                        /\ queue' = Append(queue, <<kind, actor>>)
                        /\ UNCHANGED total
Serve == /\ queue /= <<>>
         /\ total' = (total + Head(queue)[2]) % 4
         /\ queue' = Tail(queue)
Next == \/ \E actor \in 1..2, kind \in {"read", "write"} : Request(actor, kind)
        \/ Serve
====
