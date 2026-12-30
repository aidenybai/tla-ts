---
"tla": patch
---

Fixes a false proof about a key whose type is `unknown`. `tla tlapm` proved that `new WeakSet().add(note)` and `new WeakMap().set(note, 1)` never throw, but they do when `note` is a number. Now it knows that they may throw or not, and that they don't after a check such as `typeof note === "object" && note !== null`.
