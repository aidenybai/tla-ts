---
"tla": patch
---

Fixes false proofs about strings that contain an escape. `tla tlapm` gave Isabelle two characters for `\\`, `\n`, `\t`, `\f` and `\r`, so it proved the false claim `Len("a\\b") = 4`. Each one is now one character, as in TLC. Results that an older version saved for such a string are proved again.
