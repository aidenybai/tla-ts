---
"tla": patch
---

A correct contract no longer fails with `The generated proof doesn't compose` because its run kept tla-ts too busy to send LS4 its input. The time limit of each prover now leaves out the time in which tla-ts couldn't answer it. A failure that an older version saved for this reason is proved again.
