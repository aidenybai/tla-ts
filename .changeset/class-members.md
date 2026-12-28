---
"tla": patch
---

`tla tlapm` no longer proves a claim that an exported class or an async, generic or callback-taking function can break. It runs the public members of an exported class, and refuses the proof when it can't tell whether an export changes state that a claim reads.
