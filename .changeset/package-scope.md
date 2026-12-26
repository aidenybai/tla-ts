---
"tla": patch
---

Reads a package in `node_modules` that has no `package.json` as Node does, without the module type of the project around it. Before, such a CommonJS package in a `"type": "module"` project ended the check with an error.
