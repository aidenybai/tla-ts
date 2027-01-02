---
"tla": patch
---

Say which claims of another module a run leaves out. When `main.ts` names what it exports or imports from `other.ts`, such as `export { put } from "./other.ts"`, neither `tla` nor `tla tlapm` looks at the contracts and laws of `other.ts`. A false contract there passed without a word. Now `tla` prints `tla-ts leaves out putContract in other.ts, which main.ts doesn't export`, and `tla tlapm` prints the same after `not proved:`. `prove()` counts them in `missingProofCount`. The exit code doesn't change. To cover these claims, run the tool on `other.ts`, or write `export * from "./other.ts"`.
