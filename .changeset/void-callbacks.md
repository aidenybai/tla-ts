---
"tla": patch
---

Check programs that call listeners faster. A callback that returns nothing now returns at once instead of searching a table of its arguments. An event emitter whose listeners grow to 1,000 takes a third of the time.
