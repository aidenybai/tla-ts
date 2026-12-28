---
"tla": patch
---

Checks a program that counts for ever in less time. tla-ts proves such a counter harmless by calling every function with the counter unknown. Before that proof, it tried a sample of the calls on every state, and now it does so only on the first one.
