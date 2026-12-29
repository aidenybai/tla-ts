---
"tla": patch
---

Stops `TLA.refines` where a step replaces a value by a different one that has the same TLA+ value, such as one Date by another or `[]` by `{}`. Such a step used to pass as one that changes nothing.

It now also stops if the value that you return holds something that TLA+ can't show, such as a Date, a function or a class with a private field, even if it never changes. Return only the parts that the spec needs, such as `date.getTime()`.
