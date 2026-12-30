---
"tla": patch
---

`tla` now checks a file whose only export is a function that a call makes, such as `export const add = makeAdd()`. Before, it said that the file exports no function. When a file exports only a class or an object that `tla` doesn't call, the output now names it and its members, such as `tla-ts calls no add of Counter: it's abstract`.
