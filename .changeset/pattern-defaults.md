---
"tla": patch
---

Keeps a function that a module uses only as a default in a destructured parameter or `catch` pattern, such as `make({ isFile = defaultIsFile })`. A TypeScript or JavaScript check of that module reported "defaultIsFile is not defined".
