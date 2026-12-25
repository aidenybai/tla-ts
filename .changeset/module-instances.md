---
"tla": patch
---

Checks a model that keeps its state in `const cart = new Cart()`, or that starts from the member of a constant such as `Status.Open`, on the fast path. A cart model with 986 states takes 46% less CPU.
