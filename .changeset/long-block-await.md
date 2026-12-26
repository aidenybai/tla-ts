---
"tla": patch
---

tla-ts now checks a model whose `await` or `yield` comes in the second half of a block with more than 64 statements. Before, it stopped with "tla-ts can't keep a suspended call that holds a state in a model's state yet".
