---
"tla": patch
---

Reports the same error as TLC when a spec compares `Any` with another value. A trace whose violating state holds `Any` now also prints what the steps before it print, as TLC does.
