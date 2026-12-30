---
"tla": patch
---

No longer passes an instance of a class for a parameter that takes the class itself, such as `kind: typeof Box`, and no longer passes the class for a parameter that takes an instance. A correct function that calls `new kind()` was reported as throwing, and a function that throws for the class could pass. Where a type also has values without the class, such as `Box | typeof Box`, `"a" | typeof Box` or `(typeof Box)[]`, tla-ts calls the function with those and says that it leaves out the class. Elsewhere it says that it can't list the parameter's values.
