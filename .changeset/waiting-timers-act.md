---
"tla": patch
---

Check what happens when another function runs before a timer or an immediate fires. A call of `setTimeout` or `setImmediate` in a model now waits in the state, and its callback runs as a step of its own, such as `Timer("start")`, in each order that Node can run it. Before, the callback ran at the end of the call, so a model could pass although a call of `close` before the timer breaks its invariant. The search keeps at most 2 calls of each function waiting. It names each function whose further calls it leaves out, and `-calls` raises the limit. `check()` returns these limits as `callLimits`.
