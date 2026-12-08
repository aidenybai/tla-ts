---
"tla": patch
---

Checking real TypeScript gets faster and more exact. A `-shared` run now checks each file against its own program, so every file prints what it prints alone, and 138 Effect files take 20% less CPU than one run per file. Check workers keep the native heap's arrays in V8's fast mode, which cuts worker CPU on Effect's Config.ts by 16%. Sets of up to 32 elements sort faster in compiled code, and the step engine checks set membership natively. Functions with `Set` or `Map` parameters no longer report a false violation when the program never names those types. When tla-ts itself crashes, the CLI prints the error and a link that opens a prefilled GitHub issue. `-continue` traces and TLC's random values now print as TLC prints them. `tla-ts prove` no longer runs tlapm from `PATH`; it reports that tla-ts has no tlapm backend.
