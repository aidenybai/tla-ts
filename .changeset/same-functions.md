---
"tla": patch
---

Adds `tla same <file>:<function> <file>:<function>`, which proves that two TypeScript functions do the same for every input, or shows an input where they differ. When it can't tell, it says why. It needs Z3 on the `PATH`.
