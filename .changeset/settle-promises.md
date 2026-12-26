---
"tla": patch
---

Checks functions that return promises faster. A check of `Effect.runPromiseExit` spends about half as long on its steps.
