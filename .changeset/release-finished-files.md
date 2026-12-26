---
"tla": patch
---

Free a checked file's memory before the next file in a `-shared` run. A file with a regular expression kept its whole heap until the run ended: after Effect's `Channel.ts`, 2.5 GB stayed in use, and now 0.3 GB does.
