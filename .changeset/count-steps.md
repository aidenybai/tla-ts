---
"tla": patch
---

A check with two or more workers no longer hangs when an error comes before nested loops, deep recursion, nested callbacks, a slow `test` of a regular expression or a loop that `await`s in the same state. A worker gave up only a single loop of 2^20 rounds. It now counts the calls, loop rounds and steps of tla-ts's own regular expression matcher in a state. Matches that run in V8's `RegExp`, such as those of `exec`, aren't counted. The worker gives up after 2^20 counted steps if the search waits for that state and the state already has a successor. The check then ends with the error that one worker reports. Each state that a worker gives up doubles the limit for every worker, so a slow state is run again only a few times.
