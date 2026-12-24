---
"tla": patch
---

Checks every import of a built-in module such as `node:process`, where a file has several of the same module. Before, only the last one counted. A file with an `import type` after an import could stop with "tla-ts can't import", and a name that tla-ts doesn't model could pass this check.
