---
"tla": patch
---

Starts faster for a TypeScript file that uses a global such as `Date`, `process` or `setTimeout`. tla-ts first tried such a file with its small copy of TypeScript's library, which doesn't declare these names, and then read the full library anyway. Now it reads the full library at once.
