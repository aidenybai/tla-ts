---
"tla": patch
---

On Node 22, a program that uses `Buffer`, `Intl` or `toLocaleUpperCase` no longer crashes with "Reflect.get called on non-object". Node 22 has no `Intl.DurationFormat`, and tla-ts now reads only the `Intl` services that the running Node has.
