---
"tla": patch
---

A step that throws and catches an error class of the model's own file, such as `class OutOfStock extends Error {}`, runs on the fast path. A bank model that rejects many of its transfers checks 4.5 times faster.
