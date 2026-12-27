---
"tla": patch
---

An `ALIAS` now reads `TLCGet("level")'` as the next state's level, and reads the level, the action and `Trace` of a last state that leaves a variable unassigned, as TLC does.
