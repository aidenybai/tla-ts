---- MODULE Clock ----
EXTENDS Naturals
VARIABLE time
CONSTANT limit
Meter == INSTANCE Meter WITH reading <- time
Bounded == time >= 0 /\ time < 200 /\ limit = 60
Late == time > 5 => time + limit > 3
Tick == time + time < 200 /\ time' = time + 1
Doubled == time + time >= time
====
