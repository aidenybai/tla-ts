---
"tla": patch
---

The CLI now finishes a check when the program that reads its output stops early, as in `tla Spec.tla | head`. Before, it printed `EPIPE: broken pipe`, said that TLA-ts crashed and exited with 1. As TLC does, it now drops the output that nobody reads and exits with the code of the check.
