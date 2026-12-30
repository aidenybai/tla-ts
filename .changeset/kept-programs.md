---
"tla": patch
---

`tla tlapm` and `prove()` now follow more unusual calls of JavaScript's own functions, so a contract no longer stops at them. Examples are a `split` or `matchAll` with a RegExp that has its own `constructor` or `Symbol.species`, a subclass of RegExp, a Proxy of a function, a `concat` that leaves a hole, an `includes` whose start is a parameter, and `JSON.stringify` with an indent that is a parameter. Where a call still can't be modeled, a contract can keep reading a plain field of an argument, such as `args[0].kind`, if no code in the program can change it.
