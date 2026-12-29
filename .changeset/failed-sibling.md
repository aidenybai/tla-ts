---
"tla": patch
---

Loads the other modules as Node does where a module throws while an earlier import of the same file still waits at a top-level `await`. The check used to stop with an error about a function applied outside its domain.
