---
"tla": patch
---

`tla` now reads a hexadecimal number with a large exponent as Java does. `-fpmem 0x0p2000` stopped it, because it read the zero as not a number.
