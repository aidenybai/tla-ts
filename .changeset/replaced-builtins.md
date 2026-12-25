---
"tla": patch
---

Reports the error that a program throws after it replaces a built-in, such as `Object.assign = () => { throw new Error("replaced"); }` in a CommonJS file, or `const target = Object; target.assign = …` in a module. Before, tla-ts dropped a call to the built-in whose result nothing used, so the check passed.
