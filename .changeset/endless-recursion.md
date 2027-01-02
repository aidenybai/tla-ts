---
"tla": patch
---

`tla` checks a program that catches the `RangeError` of an endless recursion, such as `const f = () => f()`. Before, the check stopped with a stack overflow. `tla` throws the error where a call repeats an earlier one with the same function, arguments and state, so the recursion can't end. The check still stops where the arguments or the objects change with each call, as in `const f = (n) => f(n + 1)`, and where a `catch` or `finally` inside the recursion would run.
