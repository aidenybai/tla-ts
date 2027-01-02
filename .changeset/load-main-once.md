---
"tla": patch
---

`tla tlapm` and `prove()` run the main file once when another file imports from it. Given a relative path or a path through a symbolic link, they ran it a second time with variables of its own, so false claims about its state could prove and true ones could fail.
