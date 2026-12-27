---
"tla": patch
---

`tla tlapm` leaves `x + 0`, `x * 1`, `x * 0` and `x % 1` out of the formulas of a TypeScript program, which makes a proof about `luxon` durations about 10 times shorter.
