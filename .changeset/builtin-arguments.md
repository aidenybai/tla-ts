---
"tla": patch
---

Fixes false proofs about JavaScript's built-in functions. `tla tlapm` ignored the start index of `includes`, so it proved the false claim `[1, 2].includes(1, 1)`. It also ignored some limits of `split(undefined, limit)` and the options of `createHash`, and it didn't throw where JavaScript throws, such as for `new Map("a")` or `"a".includes(/a/)`. `reduce`, `map`, `find`, `flatMap`, `Array.from` and similar functions now see what a callback changes in the list. It now refuses `take`, `drop` and the other helper methods of an iterator, `concat` with `Symbol.isConcatSpreadable`, a `RegExp` with its own `flags` or `constructor`, and a few rare calls, such as `Object.assign` with a primitive. Before, it gave a wrong result for them. An `Array` method that is called on a string or a number, such as `Array.prototype.map.call("abc", run)`, now passes the callback an object, as JavaScript does.
