---
"tla": patch
---

Checks a spec with a `VIEW` and temporal properties with the compiled search, when the `VIEW` is a tuple of the spec's variables. Before, only the interpreter checked it. The compiled search now also compares functions, inside other functions, whose keys may be integers or model values.
