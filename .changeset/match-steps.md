---
"tla": patch
---

Runs `pattern.test(text)` on the fast path. A regular expression in one function no longer moves the whole model to the full engine: only the functions that use `exec`, `match`, `replace` or `split` with it run there. A sign-up form with 5,423 states takes 4.9 s of CPU time instead of 20.2 s.
