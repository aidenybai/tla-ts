---
"tla": patch
---

`tla tlapm` proves fewer false claims about programs that export a class, or a function that it can't run. Before, it assumed without checking that such an export changes nothing that a law, a contract or an invariant reads. Now it does this:

- It runs the constructor, public methods, getters, setters and static methods of an exported class, so a claim that one of them breaks isn't proved.
- It refuses the proof if it can't run an export whose code may change what a claim reads. Examples are an async or generic function, or a function that takes a callback.

Some cases remain, such as a protected method, a method that the program replaces on the prototype, and a function that an export returns. https://github.com/aidenybai/tla-ts/issues/3745 and https://github.com/aidenybai/tla-ts/issues/3750 list them.

Some valid programs that proved before are now refused:

- a law and an async function that read the same variable
- a law that reads an object, next to a class whose method writes a field of its own nested object
- a law that reads a variable, next to a class that stores a function and calls it

The refusal names the export and the variable:

```
tla-ts can't prove that readLater leaves count alone, which a law, a contract or an invariant reads: main.ts:3:14 tla-ts can't prove a call of readLater, which suspends
```

If you see it, do one of these:

- Move the code that changes state into an exported function that the prover can run, such as one that isn't async, and keep the rest free of that state.
- Put the claims in a separate file that imports only what they need. The proof then says nothing about the exports that you leave out, so check those with `tla`.
