---
"tla": patch
---

Gives `TLCGet("level")'` and `Trace'` inside `ENABLED` TLC's values. The states that `ENABLED` tries have no predecessor, so `TLCGet("level")'` is 1 and `Trace'` holds only the tried state. Only specs that read one of them are affected:

- `check()` and the CLI accepted specs that TLC rejects. For an action that needs `TLCGet("level")' > 1`, weak and strong fairness made the action happen, though TLC never counts it as enabled.
- They also rejected specs that TLC accepts. Under fairness, an action that needs `TLCGet("level")' = 1` gave a violation. An action with the guard `ENABLED (x' = x + 1 /\ TLCGet("level")' > 1)` was taken, so an invariant could fail in a state that TLC never reaches.
- With `= 1` in that guard, the action was never taken, so any violation after it was missed.
