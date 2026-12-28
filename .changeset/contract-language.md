---
"tla": patch
---

Adds laws, invariants and contracts that you write in ordinary TypeScript with `TLA` from `tla`, such as `TLA.forall`, `TLA.invariant` and `TLA.contract`. `tla` checks them and `tla tlapm` proves them, over classes, callbacks, thrown errors and npm packages. The `TLA` functions replace the JSDoc tags: write `TLA.fair(action)` instead of `@fair`, and each old tag now fails with the call to use.
