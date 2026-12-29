---
"tla": patch
---

`tla tlapm` no longer proves a claim that code can break through a function that a class holds, a replaced method, a protected member, or an object that another object holds.

Some valid programs are now refused, because tla-ts can't tell that nothing changes what the claim reads:

- A claim that reads a constant object is refused when code that tla-ts can't run does more with the object than read its fields. Printing it, copying it, or passing it to a function is enough. If the object holds only plain values, declare it with `Object.freeze`, such as `const limits = Object.freeze({ max: 1 })`. The error suggests this. The Fiber example needs it for its `Yield` constant.
- A claim that reads a module variable is refused beside an exported class when the program also writes `list[index] = value` through a parameter, writes a property that shares a method's name, or uses the class as a value, such as in `[Api]`. Writing to an array or object that a `const` declares with a literal is fine.
