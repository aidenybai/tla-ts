---
"tla": patch
---

A check with two or more workers no longer hangs when a state late in the queue runs a loop of many rounds. While the search waited for a worker, it expanded that state early and didn't stop, even after the worker answered. It now leaves the state once the worker answers, and expands it at its turn.
