---
"tla": patch
---

`tla tlapm` and `prove()` refuse a law, an invariant or a contract that assigns the state, as `tla` does. They ignored the write and could prove a false claim. If an invariant calls code that changes the state, the proof now lists that as an assumption.
