---
"tla": patch
---

`tla` runs Node's `util.debuglog`. A logger that `NODE_DEBUG` turns off writes nothing, as in Node. One that it turns on stops the check where it writes, because its line holds the process's id.
