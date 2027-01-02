---
"tla": patch
---

Proves more about a value whose type is `unknown`, and no longer proves that it equals itself. `tla tlapm` now accepts such a value in `Array.isArray`, `Object.is`, `Boolean` and the `Number.is…` tests, and knows that `typeof note === "undefined"` and `note === undefined` are the same test. After `typeof note === "string"` it knows that `note` is neither `NaN` nor `undefined`. It no longer proves `note === note`, which `NaN` breaks, and no longer takes two different fractions, or two symbols of the same description, for one value. For two unknown values it no longer proves that `===` and `includes` agree, because they differ when both are `NaN`. It also knows that a `Set` or a `Map` stores the key `-0` as `0`.

A contract such as `exit.value === args[0].note`, for a function that returns its `unknown` argument, proved before and doesn't now. It's false when the argument is `NaN`. Write `TLA.eq(exit.value, args[0].note)` or `Object.is(exit.value, args[0].note)` instead.
