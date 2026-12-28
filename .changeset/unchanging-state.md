---
"tla": patch
---

`tla` checks `TLA.eventually`, `TLA.leadsTo` and `TLA.refines` in a program whose actions never change its state. It used to pass them without looking at any state.
