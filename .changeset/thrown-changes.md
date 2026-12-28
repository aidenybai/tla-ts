---
"tla": patch
---

`tla` checks the states that a re-exported function reaches when it changes the state and then throws. It used to explore no state if no call both changed the state and returned, so it could pass a file whose invariant fails.
