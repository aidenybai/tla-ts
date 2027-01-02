---
"tla": patch
---

`tla -coverage` now counts the reads of a variable correctly when a `LET` with an `INSTANCE` replaces it with a `LET` that names another instance's operator, such as `LET Z == INSTANCE P WITH s <- (LET r == J!Val IN r) IN Z!Val`.
