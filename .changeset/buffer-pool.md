---
"tla": patch
---

A check no longer finds a new state for each `Buffer.from` call. Node cuts small Buffers out of a shared pool, and the position in that pool was part of every state.
