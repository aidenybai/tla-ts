---
"tla": patch
---

Checks TypeScript and JavaScript in Jest and in Vitest's `vmThreads` and `vmForks` pools, where `compile()` failed on a file of a package without `"type": "module"`, and on any `import` in Jest.
