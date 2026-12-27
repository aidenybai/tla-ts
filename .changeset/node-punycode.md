---
"tla": patch
---

Runs Node's punycode in a package under node_modules that requires it, so a check loads node-fetch 2, whatwg-url and tr46. Where Node prints its deprecation warning, such as in the program's own files, the check still stops.
