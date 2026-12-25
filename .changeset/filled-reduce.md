---
"tla": patch
---

Checks a step whose `reduce` callback fills its accumulator, such as `rows.reduce((counts, row) => { counts[row.id] = 1; return counts; }, {})`, on the fast path.
