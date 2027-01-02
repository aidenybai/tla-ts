---
"tla": patch
---

`-workers N` no longer starts N workers for a small search of a TLA+ spec. A search that needs the general evaluator now runs on one thread first. Once it has run for as long as the spec took to load and two states wait, it starts N - 1 workers and goes on as the last one.
