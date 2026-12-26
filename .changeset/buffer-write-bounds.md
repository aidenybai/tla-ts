---
"tla": patch
---

`Buffer.allocUnsafe(8).writeUInt32BE(7)` and the other number writers no longer stop a check at uninitialized memory. A read of a byte that no write set still does.
