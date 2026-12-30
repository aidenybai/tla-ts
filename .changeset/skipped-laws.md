---
"tla": patch
---

Report a law that a proof leaves out. Beside a contract or `TLA.forall`, `tla tlapm` used to skip an exported function that returns a boolean and has a parameter that tla-ts can't state, such as `unknown`, a function, a `Map`, a `Date`, a default or a rest list. It printed only that it assumed the function changes nothing, and it exited with 0 even when the law was false. It now prints `not proved:` with the law and the reason, and it exits with 3. `prove()` counts the law in `missingProofCount`. A function with a written type guard, such as `note is string`, isn't a law.
