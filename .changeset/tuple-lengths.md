---
"tla": patch
---

Fixes false proofs about tuples with optional elements. For a parameter of type `[number, number?]`, `tla tlapm` took the length to be always 2, so it proved the false claim `pair.length === 2`. It now also covers a caller that passes `[1]`.
