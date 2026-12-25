---
"tla": patch
---

Makes `compile()` faster on a file that imports many others. It parses each file once, where it parsed some files four times.
