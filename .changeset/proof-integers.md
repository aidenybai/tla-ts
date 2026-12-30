---
"tla": patch
---

`tla tlapm file.ts` now prints `assumed: Numbers are integers, and no result passes 2^53` when a proof ranges over numbers. A proved invariant can still break in JavaScript on a fraction or on a sum past 2^53.
