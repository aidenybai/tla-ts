---
"tla": patch
---

Proves programs that render React components on the server or use all of `zustand` or `decimal.js` with `tla tlapm`. A proof can now run writes to the console, `console.createTask`, `Object.seal`, `run` and `getStore` of `AsyncLocalStorage`, and a read of a property that `import.meta` doesn't have.
