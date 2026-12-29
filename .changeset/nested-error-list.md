---
"tla": patch
---

When the constructor of an argument throws, the error's list of nested expressions goes on into the constructor's call. Before, the list could stop just before it.
