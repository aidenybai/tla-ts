---
"tla": patch
---

Reports an evaluation error, such as a failed `Assert`, without searching again from the start, so a check that fails late finishes with about a third of the work. Runs with a `VIEW`, symmetry, temporal properties, several workers or `-continue` still search again.
