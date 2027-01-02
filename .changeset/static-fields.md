---
"tla": patch
---

A claim that reads a static field named `#count`, `"count"` or `["count"]` no longer proves where an export that the prover leaves out may change the field. An example is `export const show = async () => Tool.raise()`, where `raise` writes `Tool.#count`. The prover follows the field through other names of the class, such as `const one: { count: number } = Tool`.
