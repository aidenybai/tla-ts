---
"tla": patch
---

Runs sloppy functions and CommonJS files in the native engine, where they ran in the slower TLA+ evaluator. `maxHeapObjects` now also stops an endless loop that runs after a call to a sloppy function or a `require` of a sloppy file.
