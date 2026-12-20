---
"tla": patch
---

Fixes the 0.0.23 crash on Node 24, where every TypeScript check stopped with `TypeError: toBase64 is not a function` (#2343). Effect checks now run up to 10× faster (#2317), with a faster typed tier for records read by a computed key. It also includes 36 other fixes and 4 features merged since 0.0.23, mostly in TypeScript checks, React and TLC parity.
