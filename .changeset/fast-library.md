---
"tla": patch
---

Starts a TypeScript model that no `tsconfig.json` includes faster: tla-ts no longer reads TypeScript's whole library for a model that uses only core globals. The CPU time of a small model falls by about 13%.
