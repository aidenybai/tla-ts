---
"tla": patch
---

Keeps a call of a function or class that a TypeScript or JavaScript module replaces. For `function run() {}`, `run = () => log.push(1)` and `const value = run()`, tla-ts judged the call by the first body and dropped it with its side effect.
