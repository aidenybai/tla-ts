---
"tla": patch
---

A check with two or more workers no longer hangs when an error comes before a long step of any kind in the same state. A worker gave up only a single loop of 2^20 rounds. It now counts the calls, loop rounds and regular expression steps of a state, and gives up after 100,000 of them if the search waits for that state. Nested loops, recursion, callbacks such as those of `reduce`, slow regular expressions and loops that `await` now end with the error that one worker reports.
