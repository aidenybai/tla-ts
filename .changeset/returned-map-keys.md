---
"tla": patch
---

Fixes a false proof. `tla tlapm` treated an object that a caller passes in as different from every object that an earlier step made, even when the caller got it from that step. It now refuses to compare the two by identity.
