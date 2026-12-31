---
"tla": patch
---

`tla` now names more of the exports that it doesn't check:

- An Effect or a package's function inside an exported object, class or array.
- A Layer, and a function that returns one.
- An object that a package makes and that your code gives a function, such as `new Queue(save)`.
- An export of type `any`.
