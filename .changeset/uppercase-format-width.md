---
"tla": patch
---

`tla` now pads the text of a `%S` in the `_format` of an `ALIAS` after it turns it into capitals, as Java does. It printed `ß` one column too wide in `%6S`.
