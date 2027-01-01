---
"tla": patch
---

Compiles a file with many imports faster. `tla` no longer looks through the exports of every module that your file can reach unless it needs one of them to build a value.
