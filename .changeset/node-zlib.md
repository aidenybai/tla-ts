---
"tla": patch
---

Runs `gzip`, `gunzip`, `deflate`, `inflate`, `unzip` and the CRCs of Node's `zlib`, at once, with callbacks and as streams. Two of zlib's calls that are pending together stop, because Node can finish them in either order. Brotli, Zstandard and ZIP archives still stop. This needs Node 26. Before 26.14, `reset()` stops, because it works differently there. A Node built on the system's zlib stops too, because its compressed bytes can differ. On Node 22 and 24, `zlib` stops as before.
