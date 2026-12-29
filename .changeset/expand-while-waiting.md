---
"tla": patch
---

Uses the main thread to expand queued states while it waits for a worker, so a check with several workers finishes sooner. The output stays the same.
