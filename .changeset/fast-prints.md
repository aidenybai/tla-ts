---
"tla": patch
---

Checks a spec that can print or set a register, but doesn't in any state it reaches, with up to 12 times fewer instructions. A `PrintT`, `Print` or `TLCSet` in `Next`, an invariant or a constraint no longer slows a search that never evaluates it.
