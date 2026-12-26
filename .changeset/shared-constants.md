---
"tla": patch
---

Check models that put a constant in their state faster, such as a reducer whose reset returns `initial`. A cart reducer with 3,405 states takes 2.1 s of CPU time instead of 15.4 s.
