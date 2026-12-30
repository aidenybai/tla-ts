---
"tla": patch
---

tla-ts now also builds arguments with a default export that has no name. Before, a check passed when only such an export built the value that breaks an invariant.
