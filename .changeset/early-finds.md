---
"tla": patch
---

Stop `find` and `findIndex` at the element that matches, as JavaScript does, where a TypeScript program's steps and checks run natively. A callback that would overflow the stack on a later element no longer ends the check with an error.
