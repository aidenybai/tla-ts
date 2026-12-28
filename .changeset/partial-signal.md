---
"tla": patch
---

Compiles a model whose types declare `AbortSignal` without `AbortSignal.any`, as `@types/react-dom` does in a program without the DOM library. An exported function with such a parameter used to stop the compile with a TypeError.
