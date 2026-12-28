---
"tla": patch
---

`tla tlapm` proves more programs that compute with dates: it decides the time of day of a date without its whole days, reads the days that `Math.min` and `Math.max` give, and rounds a division such as `Math.floor((count * 60 + 21) / 60)` without a solver.
