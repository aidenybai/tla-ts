---
"tla": patch
---

`tla tlapm` and `prove()` write an array's element or a record's key as JavaScript does. They could prove a false claim, such as that `items` stays empty after `items[items.length] = item`, because the proof took a write past the end of an array, or to a new key, to change nothing.
