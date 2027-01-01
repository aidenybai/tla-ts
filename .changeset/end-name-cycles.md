---
"tla": patch
---

`tla tlapm` throws a `RangeError`, as Node does, where a program reads or writes through a proxy in the prototype chain of its own target. It also names a `const` array that is initialized with itself as a part it can't prove. Before, it crashed or never ended.
