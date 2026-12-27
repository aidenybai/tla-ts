---
"tla": patch
---

Ends the check of a small model whose counter goes through a helper, such as `count = next(count)` where `next` adds 1, when nothing reads the number. It used to count until the heap was full and stop with exit code 255. tla-ts now names the counter and exits with 0.
