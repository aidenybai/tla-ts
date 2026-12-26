---
"tla": patch
---

Checks some specs up to 6 times faster: those that test membership in a named infinite set, such as `TxIDs == Nat \X Nat` or `Ts == Nat \ {0}`, or in an operator's set that is empty for some arguments, such as `Quorums(S)` for `S = {}`. One such test made the whole check run on the slower interpreter.
