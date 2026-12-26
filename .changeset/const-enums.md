---
"tla": patch
---

tla-ts now keeps a `const enum` that a file declares next to a re-export, where the project sets neither `isolatedModules` nor `verbatimModuleSyntax`. Before, the enum was missing when another file imported it, and the check stopped as the program loaded.
