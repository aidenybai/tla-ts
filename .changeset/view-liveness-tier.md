---
"tla": patch
---

Checks a large spec with a `VIEW` and temporal properties with the compiled search, when the `VIEW` is a tuple of the spec's variables. The interpreter starts the search and hands it over once enough states are queued, so a small spec costs what it did before. The compiled search now also compares functions, inside other functions, whose keys may be integers or model values.
