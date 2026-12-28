---
"tla": patch
---

Uses less stack to prepare long functions for a check. The walks that resolve names, find an operator's level and find the definitions it reads no longer take a call for each nested `LET` body and `ELSE` branch.
