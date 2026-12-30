---
"tla": patch
---

`tla tlapm` now exits with 3 when it leaves a law out of a proof. This also happens for a correct program that exports a helper such as `(value: unknown): boolean => typeof value === "string"` beside a contract or `TLA.forall`, because an exported function that returns a boolean is a law. To keep such a helper out of the proof, don't export it, or write a type guard such as `value is string` as its return type.

Before, a law was skipped when tla-ts couldn't state one of its parameters, such as `unknown`, a function, a `Map`, a `Date`, a default or a rest list. The run exited with 0 even when the law was false. Now it prints `not proved:` with the law and the reason. `prove()` counts the law in `missingProofCount`, and also a property of behaviors such as `TLA.eventually`, which a proof leaves to the model checker.
