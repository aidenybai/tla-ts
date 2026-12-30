---
"tla": patch
---

`tla` now passes the groups of a match to `String.prototype.replace` when a proxy is on the prototype chain of `Array.prototype`. `"aXb".replace(/(X)/, "[$1]")` gave `a[$1]b`.
