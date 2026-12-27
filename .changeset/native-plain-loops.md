---
"tla": patch
---

Checks a loop in an async function or a generator faster when nothing in the loop awaits or yields. tla-ts now runs the whole loop as native code instead of evaluating each turn.
