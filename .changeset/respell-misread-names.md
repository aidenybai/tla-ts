---
"tla": patch
---

`tla tlapm` reads names that Node reads and TypeScript reports as errors, such as a name with a letter from a newer Unicode version or a field named with an escaped `static`. Before, it could prove a false claim about a program with such a name. It also proves programs that use a property name such as `$a` or `é`, where `tlapm` stopped with a parse error.
