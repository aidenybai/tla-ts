---
"tla": patch
---

Keeps a side effect behind a test of a string or number whose value tla-ts can't tell before it runs the program. For `typeof "A".toLowerCase() === "string" ? log.push(1) : 0`, it judged the condition to be false and dropped the call. `switch`, `Number.isInteger`, `Number.isSafeInteger`, `Number.isFinite` and `Number.isNaN` had the same fault.
