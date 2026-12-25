---
"tla": patch
---

A JSON object or another record with thousands of fields no longer slows a check in proportion to the square of its field count. A check that reads an object with 20,000 keys now takes about a third of the CPU time.
