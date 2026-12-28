---
"tla": patch
---

Says when tla-ts builds a parameter only with values that leave out part of its type, such as an `Outcome<string>` that the file builds only with `fail(): Outcome<never>`. The note reads `tla-ts calls decode only with …`, and the closing line no longer counts the function as checked. Before, such a check passed without a warning.
