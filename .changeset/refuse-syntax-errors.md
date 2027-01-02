---
"tla": patch
---

`tla tlapm` refuses a program with a syntax error that TypeScript's parser reports and Node rejects, such as a missing `)`. Before, it could prove a program that Node can't run.
