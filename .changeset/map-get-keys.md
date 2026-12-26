---
"tla": patch
---

Calls a function with each key of a `Map` that it passes its parameter to with `get`, as it does for `has`. Before, a check could pass without running the code behind a test such as `if (costs.get(item) !== undefined) { … }`.
