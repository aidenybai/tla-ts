---
"tla": patch
---

Ends the check of a TypeScript program whose step compares the clock's times too often. A callback that calls `setImmediate` again after each slow turn made the check run for minutes without an answer. It now stops within seconds and names the limit of 16 comparisons.
