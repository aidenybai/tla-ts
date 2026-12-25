---
"tla": patch
---

tla-ts now leaves out the imports and exports that tsc leaves out in a package whose `package.json` has no `type`, such as an import of an interface without the word `type`. Before, the check stopped as the program loaded. Working out which re-exports are types also takes less time, as it no longer loads TypeScript's standard library.
