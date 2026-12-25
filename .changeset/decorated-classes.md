---
"tla": patch
---

Compiles a class with a decorator as `tsc` does when the project has a `tsconfig.json`, also where the class has no fields. Before, such a file stopped with a syntax error, because Node can't run decorators.
