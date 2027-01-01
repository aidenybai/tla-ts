---
"tla": patch
---

`tla tlapm` knows that a built-in function throws for a `BigInt` or a symbol where it needs a number, as in `items.slice(1n)`. `split` converts its limit as JavaScript does.
