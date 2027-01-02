---
"tla": patch
---

Reports an evaluation error, such as a failed `Assert`, without searching again from the start when the path to the error costs much less to rebuild than the search. A check that fails late then no longer repeats its whole search. These runs still search again: a `VIEW`, symmetry, temporal properties, several workers, `-continue`, and a step that builds a function entry or passes a recursive operator an argument that can fail without being read.
