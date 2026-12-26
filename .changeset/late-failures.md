---
"tla": patch
---

Reports an evaluation error, such as a failed `Assert`, without searching again from the start, so a check that fails late no longer repeats its whole search. Runs with a `VIEW`, symmetry, temporal properties, several workers or `-continue` still search again.
