---
"tla": patch
---

Runs `node:timers` and `node:timers/promises`, and `util.promisify` of `setTimeout` and `setImmediate`. A program that used them stopped. `setInterval` of `timers/promises` and the option `ref: false` still stop.
