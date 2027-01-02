---
"tla": patch
---

`check` no longer adds the modules of `moduleOperators` to the `extends` of a parsed module that you pass as `source`. A later check of that module failed with "Cannot find source file for module".
