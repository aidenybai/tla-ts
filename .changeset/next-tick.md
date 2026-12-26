---
"tla": patch
---

Runs `process.nextTick` in the order Node runs it: before promise callbacks in most programs, and after them where Node does that, such as in an ES module with top-level `await`. `util.callbackify` now works too. Before, both stopped with "tla-ts can't run the host's process" or "tla-ts can't run Node's process.nextTick".
