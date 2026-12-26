---
"tla": patch
---

Reads the type of a member that a package in the project's `types` adds to a built-in object, such as `Error.stackTraceLimit` from `@types/node`, when an imported function returns it. A check took the type as `any`, skipped each function that took it, and could pass on a file whose invariant fails.
