---
"tla": patch
---

`tla tlapm` no longer proves a claim that an exported class or function can break. It now runs the public members of an exported class. Before, it assumed that a class, or a function that it couldn't run, changed nothing that a claim reads.

Some valid programs that proved before are now refused. This happens when the prover can't run an export and can't tell whether it changes state that a law, a contract or an invariant reads. Examples are an async or generic function that uses the same variable as a law, and a class that may share an object with its module. The refusal names the export and the variable:

```
tla-ts can't prove that readLater leaves count alone, which a law, a contract or an invariant reads: main.ts:3:14 tla-ts can't prove a call of readLater, which suspends
```

If you see it, do one of these:

- Move the code that changes state into an exported function that the prover can run, such as one that isn't async, and keep the rest free of that state.
- Put the claims in a separate file that imports only what they need. The proof then says nothing about the exports that you leave out, so check those with `tla`.
