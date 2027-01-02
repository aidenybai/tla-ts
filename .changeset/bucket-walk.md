---
"tla": patch
---

Checking a TypeScript file whose constructors write to objects that the module made takes less time. Before, each write looked up every property of the object again.
