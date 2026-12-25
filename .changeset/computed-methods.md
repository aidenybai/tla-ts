---
"tla": patch
---

Fix checks that stopped with "tla-ts can't call a function that its script names nowhere else". This happened when a program reached a method only through a computed name, such as `handlers[name](1)`.
