---
"tla": patch
---

`tla tlapm` matches a pattern that takes only some digits, such as `/^(3[0-1]|[0-2]?\d)/`, against the text of a number of the state. `parse` of `date-fns` reads days, months and hours this way.
