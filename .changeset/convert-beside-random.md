---
"tla": patch
---

Fixes a false proof about code that uses a value beside a random value or the time. JavaScript throws a TypeError for a symbol in `${Math.random()}${value}`, but `tla tlapm` skipped the conversion of `value`, so it proved that the template never throws. It now converts each value of a template, of `+` and of `Math` functions such as `Math.pow` and `Math.hypot`, and runs its `valueOf` or `Symbol.toPrimitive`.

A template, `+` or a `Math` function with a random value or the time now refuses a value of type `unknown` that can be an object, as the same code without the random value already did. The object's `toString` can throw, or change state that the claim reads. After a test such as `typeof value === "string"`, the claim can still prove.
