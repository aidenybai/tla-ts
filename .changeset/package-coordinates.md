---
"tla": patch
---

Stops the check of a mounted React component at a click where a package tests where the click happened, for example with `typeof event.clientX === "number"` or `event.clientX === 0`. The check used to go on with a wrong answer and could pass. Where a package reads such a coordinate in another way, a line now names the package and says that no check covers a branch that depends on it.
