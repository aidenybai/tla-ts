---
"tla": patch
---

Checks TypeScript models faster. More of a model's functions run on the fast path, which skips the full JavaScript semantics:

- functions that find an item in a list and change it, or take an item off one list and add it to another
- `String`, `Number`, `Boolean`, `Infinity` and `NaN`
- loops, `switch`, `throw`, destructuring, optional chaining, template strings, bitwise operators, `Math.min`, `Math.max` and most array methods
- functions from imported files, also when such a file has other functions that can't run on the fast path (#2828)
- models whose starting values come from a function, as in `let board = makeBoard(3)`

A job queue with 3,085 states takes 1.3 s of CPU time instead of 5.5 s. A model with 21,845 states that imports a file with a `try` statement takes 1.5 s instead of 15 s.

This also fixes a wrong pass: Node throws a `TypeError` where a function declares a `using` variable with an object that has no `Symbol.dispose` method.
