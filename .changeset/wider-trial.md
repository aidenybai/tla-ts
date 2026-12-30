---
"tla": patch
---

Gives up faster on proofs that nothing reads an endless counter. Before such a proof, tla-ts calls each function with a few arguments to see whether the proof can succeed. When the functions take at least 100 times as many combinations of arguments, tla-ts now makes these calls in every state it has found, not only in the first. One model whose function takes 10,000 combinations went from 71 to 3 seconds of CPU time.
