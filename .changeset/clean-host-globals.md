---
"tla": patch
---

Checks a TypeScript program on Node's own globals when you call tla-ts from code that has added, removed or replaced some, such as a test framework, a polyfill or fake timers. Before, the program saw the changed globals, and its verdict could change with them.

The CLI and the library also follow a file in `NODE_OPTIONS` or `--require` that replaces a global, such as `fetch`. Before, both kept the global that tla-ts was built with.
