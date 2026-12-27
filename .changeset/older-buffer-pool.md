---
"tla": patch
---

Keeps the pool that Node takes small Buffers from out of the state on Node 26.0.0 to 26.7.0. An action that made a small Buffer there gave up to 8,192 states instead of 2, and an invariant that made one stopped.
