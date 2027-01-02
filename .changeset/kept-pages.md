---
"tla": patch
---

A check of a TypeScript file whose functions take objects now uses less CPU time. After each call, tla-ts tests whether the call changed anything that existed before it. That test no longer builds and compares the call's own arguments.
