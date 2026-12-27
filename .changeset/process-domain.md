---
"tla": patch
---

Reads `process.domain` as `null`, as Node does until a program loads the `domain` module. `asap` reads it before each flush, so callbacks and async filters of `nunjucks` stopped. A write to `process.domain` and the `domain` module still stop.
