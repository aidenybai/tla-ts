---
"tla": patch
---

Clicks the links of a React component and what they hold. After a click that leaves the page, tla-ts checks the invariants and fires no further event. Before, it never clicked them, so a bug in such a handler passed.
