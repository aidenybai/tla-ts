---
"tla": patch
---

Models run faster when a function changes an item that it finds in a list, such as `const item = items.find((entry) => entry.id === id); item.count += 1`, or changes the items of a list in a `for...of` loop. A shopping cart model with 2,227 states takes 3 s of CPU time instead of 9 s (#2828).
