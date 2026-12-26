---
"tla": patch
---

An exported async function with no parameters that resolves to `false` now stops the run even when it doesn't read the module's state. Before, the run passed.
