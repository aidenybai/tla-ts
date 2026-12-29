---
"tla": patch
---

`tla tlapm` no longer proves a claim that code can break through an object that another object holds, a function that a class holds, a method that the program replaces, a protected member, or a JavaScript file that the program imports.

It also refuses to compare an argument with a constant object that a caller can get, because the caller can pass that object back.

Some valid programs are now refused. A claim that reads a constant object is refused in these cases, because tla-ts can't tell that nothing writes the object:

- Code that tla-ts can't run, such as an async function, does more with the object than read its fields. Printing it, copying it, or passing it to a function is enough.
- The module exports the object, and code that tla-ts can't run reads it or writes any object.

If the object holds only plain values, declare it with `Object.freeze`, such as `const limits = Object.freeze({ max: 1 })`. The error suggests this. The Fiber example needs it for its `Yield` constant.
