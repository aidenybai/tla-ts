---
"tla": patch
---

`tla` now finds the operators of a `LET` with an `INSTANCE` inside the `WITH` of another instance, such as `Z == INSTANCE B WITH s <- (LET W == INSTANCE B WITH s <- x IN W!Val)`.
