---
"tla": patch
---

Under Bun, the CLI no longer walks the whole heap to read its limit, which took most of the time of a run in a warm process. It also accepts the same program sizes as on Node.
