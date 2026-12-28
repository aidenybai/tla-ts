---
"tla": patch
---

`tla` no longer gives a wrong result for a program whose recursion almost fills the check's stack. A check that overflowed its stack while it loaded the program could go on with half-made native code. It could then miss a violation or report one that doesn't exist.
