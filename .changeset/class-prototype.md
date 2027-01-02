---
"tla": patch
---

`-checkTypes` no longer reports a correct function that returns a class. It took `Box.prototype` for a full `Box`, so it reported a missing field, such as "get returns a function whose prototype.value is undefined, outside its return type typeof Box". Only an instance holds the fields. `-checkTypes` now checks the methods of a class's `prototype`, and not its fields, accessors and abstract methods.
