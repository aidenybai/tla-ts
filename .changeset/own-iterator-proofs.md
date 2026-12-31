---
"tla": patch
---

`tla tlapm` stops at a call that hands an array with its own iterator to one of JavaScript's own functions. It could prove a false claim, such as that `new Intl.ListFormat("en").format(list)` reads the array's elements, because the proof ignored the iterator.
