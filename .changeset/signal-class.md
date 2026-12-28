---
"tla": patch
---

Tells an `AbortSignal` by its class as Node does, through `instanceof`, `Object.getPrototypeOf(signal).constructor.name` and `Symbol.toStringTag`. node-fetch 2 and 3 test the `signal` option this way, and the check used to stop there.
