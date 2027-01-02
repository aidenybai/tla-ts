---
"tla": patch
---

Gives `Next` the right `TLCGet("level")` and `Trace` while it computes a successor. Only specs that read one of them are affected:

- `check()` with a `trace` accepted wrong traces. It gave `Next` a level one too high in the first step, and in every step of a trace that names its actions. A first step that needs `TLCGet("level") = 2` passed, though the spec can't take it.
- The same fault rejected correct traces, such as one whose first step needs `TLCGet("level") = 1`.
- `check()` with a `trace` also gave `TLCGet("level")'` the level of the current state instead of the next one.
- `-dfid`, `-simulate` and `-generate` gave `TLCGet("level")'` the value 0 and left the successor's predecessors out of `Trace'`. They never took a step that needs a higher level or a longer `Trace'`, so they missed any violation after it.
- With `version: "1.7.4"`, `-dfid` gives an invariant or a constraint on an initial state level 0 instead of 1, as breadth-first search does.
