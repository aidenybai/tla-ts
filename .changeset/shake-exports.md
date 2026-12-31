---
"tla": patch
---

Keeps code with side effects that a check of TypeScript or JavaScript dropped because it read the wrong export. tla-ts took an export for a local variable of the same name in `export { other as flag }`. For a name that two `export *` statements provide, it used the first one, although `ns.flag` is `undefined` there. It also dropped a module whose exports pass through a cycle of `export *`, and then stopped with an uncaught error for a program that Node runs.
