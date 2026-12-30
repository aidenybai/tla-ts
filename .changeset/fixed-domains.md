---
"tla": patch
---

Keeps a spec on the fast search when it tests `x \in DOMAIN f` and `f` never gains or loses a key. Before, such a test sent the whole spec to the slower interpreter.
