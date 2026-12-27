---
"tla": patch
---

`tla tlapm` leaves `x + 0`, `x * 1`, `x * 0` and `x % 1` out of the formulas of a TypeScript program. It can now prove programs that add up `luxon` durations, whose formulas were too long before.
