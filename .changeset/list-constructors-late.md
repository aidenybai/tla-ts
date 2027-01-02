---
"tla": patch
---

Compiles a file with many imports faster. `tla` no longer looks through the exports of every module that your file can reach unless it needs one of them to build a value. A note about a field that TLA+ can't name shows `[token]` for a symbol, without TypeScript's internal id, and adds the file and line of the symbol when two have the same name.
