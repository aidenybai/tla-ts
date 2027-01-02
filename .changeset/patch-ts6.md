---
"tla": patch
---

Checks TypeScript faster and installs smaller. The TypeScript 6 compiler inside the package no longer carries the editor services that `tla` never runs, and a project's files are parsed once. `tla` no longer loads a project's packages to find out whether the project imports a file. It reads the members of the interfaces in TypeScript's libraries and in packages only when your code uses them. It also compiles a module that re-exports a name without checking the module's types first.
