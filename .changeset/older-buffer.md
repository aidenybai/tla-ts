---
"tla": patch
---

Runs `Buffer` in a TypeScript or JavaScript check on every Node 26 release. A check that used `Buffer` stopped with "tla-ts can't run Node's buffer, which it doesn't model yet" on each release except 26.15.1.
