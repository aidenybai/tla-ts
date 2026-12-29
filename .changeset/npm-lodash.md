---
"tla": patch
---

Proves programs that fill a `WeakMap` or `WeakSet`, as lodash does. The proof drops an entry when the step that made its key ends and neither the state nor the caller can hold that key. It keeps an entry whose key an earlier step made, so it still refuses a program that keeps replacing such a key. It also proves an invariant that reads an object that the state holds twice.
