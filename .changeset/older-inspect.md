---
"tla": patch
---

Prints a class instance with a string `href` through Node's `util.inspect` and `util.format` on Node 26.0.0 to 26.13.1. A check there threw a `TypeError`, so a program that caught it got a wrong result, such as a false violation. An inspected `ArrayBuffer` now stops by name on these releases too. On Node 26.0.0, `util.types.isDataView` was missing, which broke `util.inspect` for most objects.
