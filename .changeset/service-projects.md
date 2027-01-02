---
"tla": patch
---

Checks a directory as a service with the `tsconfig.json` of its project. A service ignored `paths` and `customConditions`, so a type that it imported through them was `any` and TLA-ts called no function that takes it.
