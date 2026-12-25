---
"tla": patch
---

Compile a file faster when its package calls its exports many times. `effect/src/Array.ts` takes about 17% less CPU.
