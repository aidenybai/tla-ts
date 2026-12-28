---
"tla": patch
---

Limits the argument lists of an exported class's constructor, as for a function. A class whose constructor has too many now gets a line that says why tla-ts skips it. Before, such a check could run out of memory.
