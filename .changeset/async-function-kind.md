---
"tla": patch
---

Fixes a false proof of programs that tell an async or generator function from an ordinary one, such as by `constructor.name`. The proof took all three for ordinary functions.
