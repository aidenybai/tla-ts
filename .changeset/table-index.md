---
"tla": patch
---

Checking a TypeScript file with functions that take thousands of built objects takes less time. A converter finds each object by its hash instead of comparing it with about 13 others.
