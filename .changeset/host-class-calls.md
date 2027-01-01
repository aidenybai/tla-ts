---
"tla": patch
---

`tla tlapm` and `prove()` call and extend host classes as JavaScript does. They proved that `TextEncoder()` and `Intl.Segmenter()` don't throw without `new`, that a class can extend `undefined` or an arrow function, and that a class which extends an `Intl` class has none of its own methods.
