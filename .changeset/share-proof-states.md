---
"tla": patch
---

Proves that nothing reads an endless counter faster on several workers. The workers now also take the proof's states where fewer states than workers wait. The proof for Effect's `Effect.ts` took between a third and half of the time.
