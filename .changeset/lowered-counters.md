---
"tla": patch
---

Ends the check of a small model that counts up for ever, such as one that only runs `store.count++`, when nothing reads the number. It used to count until the heap was full and stop with exit code 255. tla-ts now names the counter and exits with 0, as it already did for larger programs.
