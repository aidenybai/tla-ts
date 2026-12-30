---
"tla": patch
---

`tla tlapm` no longer treats a variable as captured by a function whose own parameter has the same name. A function that a step makes then adds fewer states, and a program whose state would otherwise depend on that variable can prove.
