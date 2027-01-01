---
"tla": patch
---

`tla tlapm` can prove a program that catches the `RangeError` Node throws for a read or a write through a proxy in the prototype chain of its own target. It throws a `TypeError`, as Node does, for a prototype that makes a circle without a proxy, and it names a `const` array that is initialized with itself as a part it can't prove. Before, it crashed or never ended.
