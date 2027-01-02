---
"tla": patch
---

`tla tlapm` proves code that uses `|`, `&`, `^`, `~`, `<<`, `>>` and `>>>` on a number that can be any integer, where the other operand is a known number. The known number of `|`, `&` and `^` must have its 1 bits next to each other, such as 1, 4, 255 or -8. tla-ts refuses other uses with the name of the operator, such as "tla-ts can't prove | of a number that depends on the state". Before, it said "text that depends on the state".
