---
"tla": patch
---

Makes `compile()` faster on a file that imports many others. It parses each file once, where it parsed some files four times. It also reads a project that targets ES5 as Node does, where it rejected some names in the files it imports.
