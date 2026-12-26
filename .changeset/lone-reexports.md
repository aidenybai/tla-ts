---
"tla": patch
---

Compiles a TypeScript project with many `export * from` files faster, if its `tsconfig.json` sets neither `isolatedModules` nor `verbatimModuleSyntax`. A model on Valibot's source, which has 245 such files, takes 45.6 billion instructions instead of 355.6 billion.
