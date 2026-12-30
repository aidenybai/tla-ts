---
"tla": patch
---

Fixes false proofs about a list, a tuple or a function that a caller passes. `tla tlapm` assumed that such a value has no property besides the ones its type lists, so it proved `(items as any).source === undefined`. It now treats such a property as unknown, as it already did for a plain object. It also proves that a deleted property is `undefined`, and answers `"source" in items` for a list or a function instead of refusing it.
