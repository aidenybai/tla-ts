---
"tla": patch
---

`tla tlapm` and `prove()` no longer take a copy of an unknown value for an empty object. For `note: unknown`, `{ a: 1, ...(note as object) }.a` counted as 1, and `Object.keys({ ...(note as object) })` as empty, so a contract that `note` breaks could prove. Now the copy may have any key that the program doesn't set or delete afterwards. `{ ...(note as object), a: 1 }.a` still proves to be 1. A contract that needs the list of the copy's keys is refused, and so is one that reads the prototype of an object that got them with `Object.assign`, because a key such as `__proto__` can change it.
