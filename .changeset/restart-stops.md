---
"tla": patch
---

Speeds up the check of a TypeScript program that has to start again on the full engine. The step that the fast engine couldn't finish ran twice more in the slow evaluator, for an error report that nobody saw. A check of `semver`'s `minVersion` now restarts after 1 second instead of 6.
