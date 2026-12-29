---
"tla": patch
---

A check of a React component against a trace now stops at a step where a package tests where on the page a click happened. It names the package, the property and the step. Before, a package that tested the position in another function got an object instead of a number, so a wrong trace could pass and a right one could fail. A test in the same function stopped the check of every trace, even one without that click.
