---
"tla": patch
---

Treats an element of a mounted React component, `document`, `window` and an event as instances of `Object`, as a browser does. `element instanceof Object` used to be `false`. `String(element)` gave `[object Object]` and now stops the check with an error.
