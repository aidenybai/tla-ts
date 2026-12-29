---
"tla": patch
---

`tla` calls a function with the values of a `Set`, a `Map`, an array, a `WeakMap` or a `WeakSet` when a helper of the file looks the parameter up in it. Before, it did so only when the function itself made the lookup, and it found no violation that needs such a value.
