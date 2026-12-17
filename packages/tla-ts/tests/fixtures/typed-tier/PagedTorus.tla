---- MODULE PagedTorus ----
EXTENDS Naturals
VARIABLES row, col, pad

Init == row = 0 /\ col = 0 /\ pad = {i * 2^24 : i \in 1..70}

East == col' = (col + 1) % 230 /\ UNCHANGED <<row, pad>>

North == row' = (row + 1) % 230 /\ UNCHANGED <<col, pad>>

Next == East \/ North
====
