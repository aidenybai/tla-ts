---
"tla": patch
---

A file that only states contracts of functions it imports now has them checked in every state that those functions reach. `tla` used to check such contracts and invariants in the first state only, and could pass false ones.
