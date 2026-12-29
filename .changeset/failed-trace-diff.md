---
"tla": patch
---

`-difftrace` now shows only what changed in the state before a successor whose `VIEW` fails, and with `-coverage` also before a successor that leaves a variable unassigned. It printed the whole state.
