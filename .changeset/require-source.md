---
"tla": patch
---

Loads `lib.ts` for `require("./lib")` or `require("./lib.js")` in a CommonJS project whose `tsconfig.json` includes both files, as Node does with tsc's output. Before, tla-ts stopped with `Cannot find module`.
