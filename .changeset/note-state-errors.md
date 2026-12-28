---
"tla": patch
---

Prints a note when a function throws an error of its own in a state, such as `"parse throws (not a violation): bad a"`. tla-ts printed this note only for a function that reads no state. Exit codes stay the same.
