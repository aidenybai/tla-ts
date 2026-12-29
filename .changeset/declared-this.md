---
"tla": patch
---

Passes the right arguments to an exported function that declares `this`, such as `function set(this: void, step: 0 | 1)`. The check could pass the value for `this` as the first argument, so it tested the wrong values and could miss a broken invariant. A function that needs a `this` is no longer called without one, and a line says so.
