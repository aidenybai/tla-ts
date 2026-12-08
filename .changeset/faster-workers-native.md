---
"tla": patch
---

Check TypeScript faster on several workers and in the native step engine. A worker builds a function's compiled body the first time it reads it, and sends a successor it repeats within one expansion once, so Config.ts at 4 workers takes 7% less CPU and 32% less memory. The step engine destructures objects and builds RegExp literals natively, which cuts 1.6M heap crossings from three expansions of Effect.ts. Parsed source ranges are two token ids, not objects. Two fixes: a rebuilt trace reseeds its generator for the state TLC has current, and a postcondition sees a rebuilt successor as TLC's does.
