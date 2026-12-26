---
"tla": patch
---

Skips an exported function whose loop never ends when you check several files, as it does for one file. Before, `tla-ts loop.ts other.ts` stopped `loop.ts` with a `TlaEndlessLoopError` and checked none of its functions.
