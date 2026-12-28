---
"tla": patch
---

Makes `check` return an error for a law or a contract whose assumptions no call meets. It returned `success` before, although it had checked nothing about it.
