---
"tla": patch
---

Checks a model with cheap steps faster on several workers. The search now measures how long it waits for its workers and expands the states itself while that takes longer than the steps.
