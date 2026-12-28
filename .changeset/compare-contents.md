---
"tla": patch
---

`tla tlapm` no longer proves `TLA.unchanged` or `TLA.eq` of an object, array, Map or Set that a call changed. Both commands compare the messages of errors, and tell apart Sets and Maps that hold an object different numbers of times.
