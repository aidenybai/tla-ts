---
"tla": patch
---

Check a model faster when a step calls a function of node:util, node:stream, node:crypto or node:zlib. tla-ts no longer runs that step a second time before it compiles the library in.
