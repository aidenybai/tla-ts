---
"tla": patch
---

Explores two states whose `TLA.view` values differ only in a private field, a closure variable, a class or another part that a trace doesn't show. The check counted them as one state and could pass although an invariant fails in the second one. A view that returns a time from the host's clock inside a `Date` now stops the check, as a view that returns `Date.now()` does.
