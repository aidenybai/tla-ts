---
"tla": minor
---

tla-ts reads TypeScript with `tsrs` 7.1.0, the Rust port of TypeScript 7.1.2, and no longer installs `@typescript/typescript6`. It loads `tsrs` as a Node addon where npm has one for your platform, and runs the `tsrs` binary where it doesn't. A model's types come from TypeScript 7.1's library, so names that only this library declares, such as `Promise.allKeyed`, now have types.
