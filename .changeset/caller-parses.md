---
"tla": patch
---

Compiles a file faster when an export takes an untyped or `any` parameter. tla-ts looks through the package for calls of such an export, and now parses each file that makes one only once.
