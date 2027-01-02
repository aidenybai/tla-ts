---
"tla": patch
---

`tla tlapm` now proves every file that you give it. Before, `tla tlapm src/a/index.ts src/b/index.ts` proved one of the two and could exit with 0 while the other was wrong. A module could also read an import from the folder of another input. Where names repeat, tla now proves each file by itself, prints its path, and keeps its results in a folder of its own.
