---
"tla": patch
---

`tla tlapm` takes an assumption of an instance, and a theorem that its own proof cites, as true only in the states where the step proves it. It took both as true in every state, so `ASSUME x = 0 PROVE [](x = 0)` was proved from an instance that gives `x` for a constant assumed to be 0.
