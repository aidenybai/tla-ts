---
"tla": patch
---

Fixes a check on several workers that could give one state two hashes while it proves that a counter which only grows can't break an invariant. The proof could then count more states than there are, and give up.
