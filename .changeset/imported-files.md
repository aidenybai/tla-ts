---
"tla": patch
---

Compiles a TypeScript file whose syntax Node can't strip when its `tsconfig.json` doesn't list the file but a file it lists imports it, as tsc does. Before, tla-ts stopped with Node's error.
