---
"tla": patch
---

Check TypeScript faster and closer to Node and TLC. TypeScript checks run in a native step engine by default, and workers expand compiled states on their own threads. `process.exit` replaces the `@initially`, `@noDeadlock` and `@terminating` tags. `@assume`, `@actionConstraint`, `@postcondition` and `@view` are gone, and `@always` needs the state before the step as its parameter. Checks render React components and fire user events, run `eval` and `Function` on strings the program spells out or builds as it runs, import Node's `events`, `util`, `process` and `path`, and follow a tsconfig's `paths`. An export that runs out of heap stops alone while the others are checked, and a check that reaches something tla-ts leaves out exits 75. The evaluator and checker match TLC in more places, including set printing and sorting, `-maxSetSize`, coverage and liveness.
