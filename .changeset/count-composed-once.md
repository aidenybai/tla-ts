---
"tla": patch
---

The number of generated states now matches TLC for an action with a nested `\cdot`, such as `A \cdot B \cdot C`. Before, tla-ts counted the intermediate states of the inner `\cdot` too.
