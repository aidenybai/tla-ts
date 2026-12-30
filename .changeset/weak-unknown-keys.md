---
"tla": patch
---

Fixes false proofs about a value whose type is `unknown`. `tla tlapm` took such a value for one that is never an object. So it proved that calls such as `new WeakSet().add(note)`, `new Map([note])` and `run.apply(undefined, note)` always throw, but they don't when the value is an object. Now it knows that `add` and `set` of a `WeakSet` or a `WeakMap` may throw or not, and that they don't after a check such as `typeof note === "object" && note !== null`. It refuses the other calls. It also refuses `"a" in note`, `Reflect.get(note, "a")`, `new Proxy(note, {})` and a write of `note.a`, where it had the same fault before.
