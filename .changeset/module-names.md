---
"tla": patch
---

Loads a CommonJS package that Rollup, TypeScript or Babel built with an import of node:http, node:https, node:url or another module of Node that tla-ts only stands in for. The check stopped at `"default" in http` or `http.__esModule` when the package loaded.
