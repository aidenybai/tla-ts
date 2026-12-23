---
"tla": patch
---

Models run faster when a function can throw an error, such as `if (count > stock) throw new Error("sold out")` (#2828).
