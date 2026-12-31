---
"tla": patch
---

`-workers N` no longer starts N workers for a small search of a TLA+ spec. A search that needs the general evaluator now runs on one thread first. It starts the workers once it has run for as long as the spec took to load and either two states wait or one state has many successors.
