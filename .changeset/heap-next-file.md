---
"tla": patch
---

In a run of several files, a file that fills Node's heap no longer ends the run. tla-ts leaves out the function that filled the heap, or stops at that file, and then checks the later files. Before, it skipped them without a note.
