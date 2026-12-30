---
"tla": patch
---

`-dump FILE` no longer keeps a check on the general evaluator. The fast search now also runs a large check that writes this file, and the file stays the same. A check of 277,726 states takes about a fifth of the instructions. `-dump dot`, a `VIEW` and `-continue` still use the general evaluator.
