---
"tla": patch
---

Compiles `import path = require("node:path")` and `export =` in a CommonJS file that a `tsconfig.json` includes, as tsc does. Before, tla-ts stopped at them with Node's error, and a `.tsx` file failed with a false `ReferenceError`.
