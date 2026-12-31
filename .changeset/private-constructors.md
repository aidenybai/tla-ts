---
"tla": patch
---

tla-ts no longer builds an argument with a private or protected constructor or static method. Before, a check could report an error that no code outside the class can cause.
