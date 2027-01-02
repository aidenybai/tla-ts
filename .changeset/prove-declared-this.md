---
"tla": patch
---

`tla tlapm` and `prove()` prove a function that declares a `this`, such as `read(this: Box | undefined)`, for every `this` that its type allows. They tried only `undefined`, and proved claims that `read.call(box)` breaks. For a built-in type such as `Date`, `tla tlapm` prints that the proof leaves those calls out.
