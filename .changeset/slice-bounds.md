---
"tla": patch
---

`tla tlapm` and `prove()` read the bounds of an array's `slice` as JavaScript does. They could prove a false claim, such as `items.slice(0, 5).length === 5` for an empty array, because the proof took an end past the array's length, or a negative index, as TLA+'s `SubSeq` does.
