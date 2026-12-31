---
"tla": patch
---

tla-ts now builds an argument with a private, protected or abstract constructor only when nothing else can build it. Before, a check could report an error that no code outside the class can cause.
