---
"tla": patch
---

Fixes `check()` ignoring your edits to a compiled spec when the program runs an `eval` string or needs a locale answer from the host. An edited config now stays in force. An edited source or refinement module stops the check with `TlaUnsupportedError`, because the edit can't be carried over. A check that starts again on the full engine no longer passes a program that violates your edited refinement module.
