---
"tla": patch
---

`tla tlapm` no longer runs forever on a TypeScript program whose loop never ends for some value that the state or a parameter can't take. It now uses the values in a parameter's type, such as `1 | 2 | 3`, to skip such a loop.
