---
"tla": patch
---

Stops passing a program wrongly when a number grows for ever and an invariant such as `count + 1 - 1 === count` fails only once the number is large enough to round. A comparison of two copies of a growing number now ends the shortcut that skipped those states, so such a program may stop at a limit where it passed before.
