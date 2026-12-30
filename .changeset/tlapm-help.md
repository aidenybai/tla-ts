---
"tla": patch
---

`tla tlapm --help` and `tla tlapm -help` now print tlapm's list of options and exit with 0. Before, they stopped with `tla tlapm does not support the tlapm option --help`. `--method help` now lists the methods and exits even when another `--method` follows it.
