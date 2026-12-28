---
"tla": patch
---

Runs `URL` on Node 26.8 and later, with `fileURLToPath`, `pathToFileURL`, `urlToHttpOptions`, `domainToASCII` and `domainToUnicode` of `node:url`. The check used to stop at the first use of one of them. A host with characters outside ASCII still stops, by name.
