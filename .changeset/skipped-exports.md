---
"tla": patch
---

`tla` now names the exports that it doesn't call or run. Before, a check could pass without calling them, with no line that said so:

- A function that a destructuring declares, such as `export const { GET } = handlers()`.
- A function whose code `tla` doesn't see and whose export declares no type, such as `export const save = debounce(…)`.
- A function whose type hides that it's one, such as `export const save: unknown = debounce(…)`.
- An Effect, a function made with `Effect.fn`, and the Effect that a called function returns.

The line "tla-ts checks 1 of the 2 functions" now counts them.
