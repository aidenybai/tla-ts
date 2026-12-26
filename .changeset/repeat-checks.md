---
"tla": patch
---

In a module with actions, every check now runs again after each step. Before, a check ran only on the start state when tla-ts saw no state variable in it, so the run could pass although the check later throws. That happened to state in an imported file, a closure, a class instance, or an object that an action changes through another name.
