---
"tla": patch
---

A check of a file that calls `node:zlib` now ends when a number counts up for ever and nothing reads it. Before, the check never ended. It now looks for such a number after 100 generated states, and it says which number it found.
