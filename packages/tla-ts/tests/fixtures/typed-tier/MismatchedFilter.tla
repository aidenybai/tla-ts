---- MODULE MismatchedFilter ----
EXTENDS Naturals
ASSUME \A n \in 1..2 : n + 1 > n
ASSUME <<1, 1, 1>> \in LET S == 1..2 IN {<<a, b>> \in S \X S \X S : a = b}
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 4
====
