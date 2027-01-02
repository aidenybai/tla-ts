---
"tla": patch
---

Report the right error for a program that moves a value from `Math.random()` with `pop`, `shift`, `splice`, `unshift`, `Object.defineProperty`, `Object.create` or an error's `cause`. The check stopped at the random value when it replayed the error. A generator could stop there without an error too.
