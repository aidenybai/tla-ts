---
"tla": patch
---

A check of a service no longer fails because overlapping calls leave different data inside a cache or another value that the trace doesn't show. The run fails only if a variable in the trace differs, or if a later call can return something else.
