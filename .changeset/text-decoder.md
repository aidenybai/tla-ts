---
"tla": patch
---

Runs `TextDecoder` for UTF-8, both the global and the one from `node:util`, with `fatal`, `ignoreBOM` and `stream`. The check used to stop at its first `decode`. Another encoding still stops, by name.
