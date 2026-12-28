---
"tla": patch
---

`tla tlapm` proves the laws of a file that the checked file exports as a namespace, with `export * as door from "./door.ts"`. It used to skip them and report success. It also reads every law that `export *` brings in the same way as one in the file itself.
