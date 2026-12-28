---
"tla": patch
---

Fixes a proof that removed an array element which JavaScript can't delete, for example with `list.length = 0`. Array methods in proofs now also write in the standard's order, so an array that a failed `splice`, `shift` or `unshift` leaves behind is the one that Node leaves.
