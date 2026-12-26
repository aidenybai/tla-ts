---
"tla": patch
---

Checks run faster where the code raises, shifts or masks BigInts, creates typed arrays from a length, or declares several variables in a loop's block. Effect's `Rational.ts` takes 9% less CPU and `Graph.ts` 4% less.
