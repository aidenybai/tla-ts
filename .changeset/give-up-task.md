---
"tla": patch
---

A check with two or more workers no longer hangs when an error comes before a loop of many rounds in the same state. The search waited for the worker that ran the loop. That worker now gives up the state after 2^20 rounds if the search waits for it, and the search expands the state itself, in order, so it stops at the error. Each time a worker gives up, it doubles the number of rounds it runs first.
