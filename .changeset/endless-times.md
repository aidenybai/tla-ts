---
"tla": patch
---

A check ends when each step stores a time a little later than the last one, as in `if (now - last < 100) last = now`. It ran without end, because each step allowed later times than the step before.
