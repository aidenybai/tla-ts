---
"tla": patch
---

Stop `some` and `every` at the element that decides, as JavaScript does, where a TypeScript program's steps and checks run natively. A callback that would overflow the stack on a later element no longer ends the check with an error, and searches that recurse inside `some` or `every` run faster.
