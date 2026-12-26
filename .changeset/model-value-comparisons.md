---
"tla": patch
---

Check a spec faster when it compares a sequence, function, tuple or set with a model value, as in `x = NIL`. Such a comparison no longer makes tla-ts restart the search on its slower evaluator.
