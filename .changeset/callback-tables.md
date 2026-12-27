---
"tla": patch
---

Stops blaming correct code when a program calls a callback with an argument that tla-ts didn't list. The callback returned `undefined`, even where its type doesn't allow that, so `onValue(1000).x` failed the check. It now returns one of its own listed results. A callback that is a type predicate now tests every argument against its type.
