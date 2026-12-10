---
"tla": patch
---

Check TypeScript faster in the native step engine. A function's program code fragments compile inline into their parent, a check step's last argument converts in its call's native run, the state's realm id lives in a native field, and startup scans only replayed definitions, so Config.ts at 4 workers takes about 7% less CPU. Fixes: a parameter typed as a 0- or 1-element tuple or as a record with numeric keys now checks instead of stopping the file, an integer literal past TLC's range skips only its export with a note, a TypeScript file that doesn't exist is reported instead of crashing, an export with a trailing optional parameter tla-ts can't list is called without it, and joining no items no longer recurses forever.
