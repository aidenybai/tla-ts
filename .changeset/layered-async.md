---
"tla": patch
---

Checks TypeScript with nested async calls faster. Each layer of `await` nearly doubled the work of a call, and now adds the same small amount.
