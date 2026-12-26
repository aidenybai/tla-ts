---
"tla": patch
---

Runs `Buffer` as the Node 26 release that runs tla-ts does. Before 26.15, base64 and hex text with a character above U+00FF decodes to other bytes, and before 26.11, a UTF-16 search from an odd offset starts one byte earlier. On 26.0.0, `indexOf`, `lastIndexOf` and `includes` stop. On Node 22 and 24, any use of `Buffer` stops with an error that names it. Before, common calls on Node 22 gave wrong results.
