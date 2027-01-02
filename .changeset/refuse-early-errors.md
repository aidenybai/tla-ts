---
"tla": patch
---

`tla tlapm` refuses a program with any syntax error that Node reports as it loads the files, such as a name declared twice, `break` outside a loop or a private name that isn't declared. It also checks the code of packages and required files. Before, it could prove a claim about a program that Node can't load.
