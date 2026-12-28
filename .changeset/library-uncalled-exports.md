---
"tla": patch
---

Makes `check` return an error when it can call none of a file's exports. It returned `success` before, although it had checked nothing.
