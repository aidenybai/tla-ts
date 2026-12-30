---
"tla": patch
---

`tla tlapm` and `prove()` follow JavaScript's rules for custom iterators. They could prove a false claim when an iterator reused its entry object in `Object.fromEntries`, ended with a truthy `done` other than `true`, had `return: null`, returned a primitive, or threw an error while it closed. They now refuse a proof about `Object.fromEntries` with an iterator that fails and has a `return` method, because V8 calls that method and the specification doesn't.
