---
"tla": patch
---

With two or more workers, a check whose arguments hold a regular expression again expands states while it waits for a worker. Before, one such argument could turn this off for the whole check. Effect's `Schema.ts` was affected.
