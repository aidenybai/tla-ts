---
"tla": patch
---

Writes every entry of a function whose keys share a name in JSON, such as a Map with the keys `null` and `"Null"`. Before, one of the two entries was lost when the JSON was read. Writing JSON also takes up to 11% fewer instructions.
