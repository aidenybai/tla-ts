---
"tla": patch
---

Fixes false proofs about global variables. `tla tlapm` took a variable that a file only declares, as in `declare global { var limit: number | undefined }`, for a new variable that holds `undefined`. So it proved `limit === undefined` in a file that sets `globalThis.limit = 1`. It now reads the variable from `globalThis`. Proofs of functions that run many times also take less time.
