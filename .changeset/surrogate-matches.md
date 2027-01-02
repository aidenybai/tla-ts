---
"tla": patch
---

Leaves an emoji whole when a pattern such as `/\B/gu` or `/(?<!b)/gu` meets it. `"b😀b".replace(/\B/gu, "-")` returns `"b😀b"`, as the ECMAScript specification requires, where Node puts a dash inside the emoji.
