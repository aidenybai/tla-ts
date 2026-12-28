---
"tla": patch
---

Load 17 more Node modules, such as `node:readline`, `node:tls` and `node:assert`. `node:path/posix`, `node:path/win32` and `node:util/types` work, and the others stop the check by name where the program uses a member without a model.
