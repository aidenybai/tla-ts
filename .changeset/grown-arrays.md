---
"tla": patch
---

`tla tlapm` and `prove()` again prove a claim about an element that an array holds from the start, such as `items[0] === 7`, where the program only adds elements with `items[items.length] = value`. The prover now claims that such an array never gets shorter than it was at the start.
