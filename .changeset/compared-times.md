---
"tla": patch
---

Tells two clock reads apart in a check that compares a state with the one `before` it, and in a fair action. A step that replaced a `Date.now()` or `performance.now()` value used to look as if it kept the value, so a false check could pass.
