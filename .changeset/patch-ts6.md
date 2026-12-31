---
"tla": patch
---

Checks TypeScript faster and installs smaller. The TypeScript 6 compiler inside the package no longer carries the editor services that `tla` never runs, and a project's files are parsed once.
