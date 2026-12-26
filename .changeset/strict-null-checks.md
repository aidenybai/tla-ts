---
"tla": patch
---

A project that turns `strictNullChecks` off no longer fails `-checkTypes` for code that TypeScript accepts, such as a function that returns `null` as a `number`. The flag prints a note and checks no type of the program. A run without the flag no longer compares its return types.
