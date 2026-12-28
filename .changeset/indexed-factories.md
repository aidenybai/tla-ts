---
"tla": patch
---

Says when tla-ts calls a function with only some of the values that its parameter's type allows, such as a `Box<S["Type"]>` that the file builds only with `boxNumber()`. The note reads `tla-ts calls decode only with …`, and the closing line no longer counts the function as checked. Before, such a check passed without a warning.
