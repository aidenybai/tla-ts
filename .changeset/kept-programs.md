---
"tla": patch
---

`tla tlapm` and `prove()` now follow more unusual calls of JavaScript's own functions, so a contract no longer stops at them. Examples are the iterator methods such as `map` and `take`, `containing` of `Intl.Segmenter`, the channels of `node:diagnostics_channel`, a `split` or `replace` whose first argument has its own `Symbol.split` or `Symbol.replace`, a subclass of RegExp, a Proxy of a function, an object as the length of an array, a `concat` with a hole or an unknown length, an `includes` whose start is a parameter, and `JSON.stringify` with an indent that is a parameter.

Where part of a `try` calls code that the prover can't follow, a contract can now still read what that part can't reach.
