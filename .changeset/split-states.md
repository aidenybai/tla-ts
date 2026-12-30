---
"tla": patch
---

Checks a TypeScript file with two or more workers in less time when one state has at least 16,384 calls and few other states wait. The workers now share the calls of such a state. `Effect.ts` takes 18 to 23% less time with four workers, and up to 17% more memory.
