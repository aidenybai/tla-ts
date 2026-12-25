---
"tla": patch
---

A model that copies or stores an error's stack now runs, where the check stopped at the first read of `error.stack`. Node never makes the calls that a model's check makes, so tla-ts keeps such a stack as text it can't tell, and stops with a message where the model looks at that text.
