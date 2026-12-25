---
"tla": patch
---

Fixes a check that stopped with an error when the config of a `@refines` module set a constant to names such as `Names = {a, b}`. A check whose compiled source or config was edited could also pass a false invariant. Both read the runtime's tables in the wrong order.
