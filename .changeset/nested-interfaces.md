---
"tla": patch
---

Checks a value inside an interface or a class that appears inside itself with other type arguments, such as the inner `Box` of `Box<Box<number>>`. tla-ts accepted any value there before, and printed no line. An interface that grows, such as `interface Chain<T> { next?: Chain<T[]> }`, is checked 8 levels deep, and a line says so. A type that grows in many places, such as six properties, is checked fewer levels deep, and the line names the number. Such an alias ran out of memory before.
