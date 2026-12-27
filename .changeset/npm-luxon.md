---
"tla": patch
---

Checks programs that call `format()` of `Intl.DateTimeFormat` without a date and ignore the text, as Luxon does to check a time zone. `tla` still stops where the program reads that text.
