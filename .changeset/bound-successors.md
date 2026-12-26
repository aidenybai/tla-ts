---
"tla": patch
---

Matches TLC where an action generates more successors than `-maxSetSize` allows, or leaves a variable unassigned in one of them: the error, the state counts and the `-coverage` counts are now the same.
