---
"tla": patch
---

Ends a check of a throttle, a rate limiter or a step that times itself. Before, each step made a new state whose times an earlier state already allowed, so the check never ended. A check of any model that stores a time from `Date.now()` or `performance.now()` can now report fewer states.
