---
"tla": patch
---

Models that keep arrays of objects run faster when a function replaces such an array with a copy, as in `runs = [...runs, run]` or `state = { ...state, runs: [...state.runs, run] }`, or with its own `filter`, `slice` or `map`. An example with 21,845 states takes 2.1 s of CPU time instead of 9.9 s (#2828).
