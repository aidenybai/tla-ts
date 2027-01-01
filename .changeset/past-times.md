---
"tla": patch
---

A check stops with an error where a fair action can run only at a time that may be over, such as `if (Date.now() < 1e12) runs = 1`, instead of reporting no error. With `-checkDeadlock`, a check stops where every step left needs such a time. Releases since 0.0.22 passed such models.
