---
"tla": patch
---

`tla tlapm` and `prove()` now run the solvers installed on your machine instead of solvers written in TypeScript. They look for Z3, cvc5, veriT, Yices, Zenon, Isabelle, LS4, SPASS, E and Zipperposition in TLAPS's directory and then on the `PATH`. By default they try an SMT solver, Zenon and Isabelle in that order, as TLAPS does. `--method` and the new `backends` option choose other solvers and time limits, and `"tlapm"` gives the whole module to TLAPS. An obligation whose solver isn't installed reports which one to install. Checking a model with `tla` still needs no solver.

`prove()` keeps each solver's results in `.tla-proofs` and reuses them on the next run. The new `cache` option sets another directory, and `cache: false` keeps nothing. Z3 and cvc5 stay running between obligations, and a later solver starts early when a core is idle.
