---
"tla": patch
---

Compiles a class that holds a growing type of itself, such as a `Box<T>` with a field of type `ReadonlySet<Box<Box<T>>>`. tla-ts ran out of memory. It now checks the class without that field and says so in a note.
