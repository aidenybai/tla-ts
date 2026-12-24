---
"tla": patch
---

Fixes a state count that was too high where a step declares a class and keeps an object of it. The check counted equal states as different ones, depending on what the program had made before the object.
