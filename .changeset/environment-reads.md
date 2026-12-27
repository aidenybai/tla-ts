---
"tla": patch
---

Puts only the environment variables that a program reads into its compiled code. The compiled code of a program that uses `process` changes once, and then stays the same when other variables change. A program that lists all of `process.env` still gets every variable.
