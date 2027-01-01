---
"tla": patch
---

`tla tlapm` and `prove()` run code that uses `ArrayBuffer` and `DataView`. They stopped with "tla-ts can't prove a call of the host's ArrayBuffer". The bytes can't depend on the state yet.
