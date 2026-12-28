---
"tla": patch
---

Writes the frames below an entry module's own in `error.stack` as the running Node 26 does. They come from Node's own source, and depend on the release, on whether the package names a type and on a top-level `await`. The check used to write those of Node 26.13.1.
