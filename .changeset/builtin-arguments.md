---
"tla": patch
---

A proof reads the start index of `includes`. Before, it ignored the index, so it proved the false claim `[1, 2].includes(1, 1)`. A proof also throws now where JavaScript's built-in functions throw, such as `new Map("a")` or `"a".includes(/a/)`, and it reads the limit of `split` when the separator is `undefined` and the options of `createHash`. It refuses a few calls that it got wrong, such as `take` and `drop` of an iterator, and `concat` with `Symbol.isConcatSpreadable`.
