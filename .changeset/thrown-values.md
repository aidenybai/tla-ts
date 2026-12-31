---
"tla": patch
---

A run of a contract no longer stops with `Attempted to check equality of integer` when a callback throws a number and the contract expects an error class. It now shows the calls that break the contract and ends with exit code 12. `--trace` compares thrown values the same way.
