---
"tla": patch
---

Checks a TypeScript model on the fast engine when a package it imports reads `Buffer`, `URL` or any global by its name. The checker took Node's own setup of those globals for a change that the package makes, and started the check again on the full engine.
