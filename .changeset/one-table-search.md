---
"tla": patch
---

Checking a TypeScript file that calls a constructor with thousands of argument lists takes less CPU. A converter searched the table of built arguments twice for each argument.
