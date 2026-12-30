---
"tla": patch
---

`tla tlapm` and `prove()` evaluate an assignment's target, key and value in JavaScript's order. They could prove a false claim about a target with side effects, such as `[getTarget().first] = source`. They also give a default function its name, so `run.name` is `"run"` after `const { run = () => 1 } = {}`.
