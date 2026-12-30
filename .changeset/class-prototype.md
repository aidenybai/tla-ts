---
"tla": patch
---

`-checkTypes` no longer reports a correct function that returns a class. It took `Box.prototype` for a full `Box`, so it reported a missing field, such as "get returns a function whose prototype.value is undefined, outside its return type typeof Box". A class's `prototype` holds its methods and accessors, and only an instance holds its fields. `-checkTypes` now checks the methods there.
