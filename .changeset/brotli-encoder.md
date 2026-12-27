---
"tla": patch
---

Compresses Brotli with Node's `node:zlib` at qualities 4, 10 and 11: `brotliCompress`, `brotliCompressSync`, `createBrotliCompress` and `BrotliCompress`. Each stopped by name before. The other qualities still stop by name.
