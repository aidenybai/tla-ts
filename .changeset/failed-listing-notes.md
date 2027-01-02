---
"tla": patch
---

A line such as `tla-ts calls read with Doc := make()` no longer names samples that no argument has, such as `string keys as {"", "a", "b"}`. tla-ts named them when it started to list a type's values, failed, and then made the value with an exported function. It also no longer names the samples of a callback's first argument when the callback returns the same value for every argument.
