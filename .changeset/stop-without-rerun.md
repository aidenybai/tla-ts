---
"tla": patch
---

Stops a check at once when a step runs a loop that only adds to an array for ever. Before, tla-ts found the loop, then ran the step again and never ended.
