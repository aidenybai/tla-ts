---
"tla": patch
---

Evaluate `UNCHANGED Op(x)` under `ENABLED` once when the step leaves `x` unassigned and the check stops with an error, so a `PrintT` in `Op` prints as often as in TLC. Accept it when the body of `Op` puts `x` in a tuple inside a `LET`.
