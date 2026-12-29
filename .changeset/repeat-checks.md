---
"tla": patch
---

A program with state now runs its checks again after each step, except a check that no state can change. Before, a check ran only on the start state when tla-ts saw no state variable in it, so the run could pass although the check later throws. That happened to state in an imported file, a closure, a class instance, or an object that an action changes through another name.
