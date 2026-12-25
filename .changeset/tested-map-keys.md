---
"tla": patch
---

Calls a function with each key of a `Map` that it tests its parameter against, as it does for a `Set`. Before, a check could pass without running the code behind a test such as `if (costs.has(item)) { … }`, with only a note about it.
