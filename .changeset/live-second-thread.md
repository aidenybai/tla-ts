---
"tla": patch
---

The native executable now also uses a second thread for a check of temporal properties with one worker. That thread expands states and evaluates the properties' predicates while the main thread builds the liveness graph.
