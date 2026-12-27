---
"tla": patch
---

Runs `-simulate`, `-generate` and `-dfid` on a TypeScript model that calls a function of node:util, node:stream, node:crypto or node:zlib, or `eval` with a string that the program builds. They stopped with "tla-ts can't", though a normal check ran the same model.
