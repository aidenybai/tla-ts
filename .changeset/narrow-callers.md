---
"tla": patch
---

Checking a TypeScript file whose export takes `any` starts faster in a large package. tla-ts reads only the files that call that export, not every file that calls another export of the same module.
