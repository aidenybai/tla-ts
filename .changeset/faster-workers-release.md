---
"tla": patch
---

Check TypeScript faster with several workers. Each worker now drops a successor it has already seen as soon as it makes it, instead of holding it to the end of the expansion. Effect's Config.ts uses about a quarter less CPU at 4 workers, with the same output.
