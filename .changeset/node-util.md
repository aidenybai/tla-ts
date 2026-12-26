---
"tla": patch
---

Runs Node's own `node:util` in a checked program: `format`, `inspect`, `inherits`, `deprecate`, `promisify` and every check in `types`. Before, a program that used them stopped with "tla-ts can't run the host's util". A part that tla-ts doesn't model yet, such as `parseArgs`, stops with its name.
