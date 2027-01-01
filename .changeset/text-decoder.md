---
"tla": patch
---

`tla tlapm` and `prove()` run code that uses `TextDecoder`. They refuse `decode` with `stream: true`, which keeps part of its input for the next call.
