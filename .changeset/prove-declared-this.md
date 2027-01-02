---
"tla": patch
---

`tla tlapm` and `prove()` stop for a function that declares a `this` which the proof doesn't pass, such as `read(this: Box | undefined)`. They proved claims that `read.call(box)` breaks.
