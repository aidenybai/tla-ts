---
"tla": patch
---

Compiles TypeScript faster when its types hold themselves. Finding the values of such types took most of the compile of Effect's largest files. tla-ts now lists a type once for each set of outer types that changes the list.
