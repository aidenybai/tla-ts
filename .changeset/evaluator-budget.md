---
"tla-ts": patch
---

Stop a check at `maxHeapObjects` in code that can suspend at an `await` or a `yield`, and in sloppy functions.
