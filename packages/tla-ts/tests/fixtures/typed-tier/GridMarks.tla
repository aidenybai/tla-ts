---- MODULE GridMarks ----
EXTENDS Naturals
VARIABLES grid, cursor
Rows == 0..2
Cols == 0..3
Init == grid = [r \in Rows, c \in Cols |-> 0] /\ cursor = <<0, 0>>
Mark == grid' = [grid EXCEPT ![cursor[1], cursor[2]] = 1 - @] /\ UNCHANGED cursor
Clear ==
  /\ grid' = [r \in Rows, c \in Cols |-> IF r = cursor[1] /\ c > cursor[2] THEN 0 ELSE grid[r, c]]
  /\ UNCHANGED cursor
Step ==
  /\ cursor' = IF cursor[2] = 3 THEN <<(cursor[1] + 1) % 3, 0>> ELSE <<cursor[1], cursor[2] + 1>>
  /\ UNCHANGED grid
Next == Mark \/ Clear \/ Step
====
