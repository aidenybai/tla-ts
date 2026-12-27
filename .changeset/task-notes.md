---
"tla": patch
---

Prints a note when an action sets a timer, calls `setImmediate`, posts a message to a `MessagePort` or starts work in `node:zlib`. tla-ts runs that callback before the next action, so a check doesn't cover another action that runs first. The note names the function and its line. State counts and exit codes stay the same.
