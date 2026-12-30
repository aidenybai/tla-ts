---
"tla": patch
---

Checks a spec up to 3 times faster when a constant from the config picks between two shapes of data, such as `IF IsReordered THEN {} ELSE <<>>`. Before, the branch that never runs could keep such a spec off the fast engine. If such a search ends within about 2,000 states, it can take up to 21% more CPU instructions, because `tla` now compiles the spec first.
