---
"tla": patch
---

Refuses a law or a contract whose `TLA.assume` and `TLA.assumes` facts can never all be true. `tla` exits with 75 when none of its calls meets them, and `tla tlapm` exits with 255 when it can show that no input does. A loop invariant that is false as its loop starts now always fails the proof, and a file that holds only `TLA.forall` laws can call `TLA.assume(fact)` inside them.
