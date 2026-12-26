---
"tla": patch
---

Checks a model faster when it keeps a large library's objects in memory and a step replaces an object or a closure with a new one of the same shape, as `cart = step(cart)` does. A shopping cart that decodes its input with Effect's Schema now takes 17 s to check, down from 25 s.
