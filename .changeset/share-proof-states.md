---
"tla": patch
---

Proves that nothing reads an endless counter faster on several workers. The workers now also take the proof's states where fewer states than workers wait. With 8 workers, the check of Effect's `Effect.ts` took 12 minutes instead of 20 in one pair of runs. It takes as long as before with 4 workers, which already shared its proof.
