# How TLA-ts works

TLA-ts transpiles TypeScript to a TLA+ module, then checks that module with its own TypeScript port of TLC. This page follows one counter through each stage and shows how to see the generated TLA+.

## The pipeline

1. `tla counter.ts` parses the file with the TypeScript compiler.
2. The front end writes a TLA+ module and a TLC configuration for it.
3. The checker parses the module, computes the initial states and searches every state the actions reach.
4. The checker prints the result in TLC's format and sets the exit code.

`tla Spec.tla` starts at step 3 with your own module and configuration. `tla tlapm` proves a file instead of checking it, as described at the end of this page.

## From TypeScript to TLA+

This is the counter from the README:

```ts
let count = 0;

export const increment = () => {
  count += 1;
};

export const small = () => count < 3;
```

The README shows its meaning as the TLA+ module below. The top-level `let` is the variable. The exported function that changes it is the action, and the exported boolean function is the invariant.

```tla
---- MODULE Counter ----
EXTENDS Integers, Sequences, FiniteSets, TLC
VARIABLES count
vars == <<count>>
Init == count = 0
increment == count' = count + 1
Next == increment
Spec == /\ Init
        /\ [][Next]_vars
small == count < 3 \* violated after three calls to increment
====
```

The module that TLA-ts checks has the same parts and more text. Pass `-frame` to print its outline before the check:

```shell
npx tla counter.ts -frame
```

The output starts with these lines:

```text
---- MODULE Frame ----
VARIABLES count
vars == <<count>>
Init == TRUE
Next == increment
Spec ==
  /\ Init
  /\ [][Next]_vars
small == TRUE
====
SPECIFICATION Spec
INVARIANTS
  small
```

The frame lists the variables, the actions in `Next` and the invariants. It leaves out the bodies, so `Init` and `small` read `TRUE`.

## The generated module

To read the module itself, call `compile` from the [API](/docs/api) and print `spec.source`:

```ts
const spec = await compile({ source, fileName: "counter.ts" });
console.log(spec.source);
```

```text
---- MODULE Program ----
EXTENDS Naturals, Integers, Sequences, FiniteSets, TLC, ESBigNat, ESNumber, ESRuntime, ProgramCode
RootOrder(r) == r.c.type = "throw"
====
```

`Program` extends two kinds of modules:

- `ProgramCode` holds your file. `spec.loadModule("ProgramCode")` returns it. For the counter it is 832 lines long.
- `ESRuntime`, `ESNumber` and `ESBigNat` describe JavaScript itself in TLA+. TLA-ts builds them from the TLA+ files in the package's `ecmascript` folder.

These lines of `ProgramCode` define the counter's state, action and invariant:

```tla
VARIABLE model
vars == <<model>>
increment == model' \in ApplyTo(NativeStep2, <<model>>)
small == ApplyTo(NativeCheck4, <<model>>)
Init == model \in InitialSet
Next == increment
```

The generated configuration is in `spec.config`. For the counter it ends with these lines:

```text
SPECIFICATION Spec
INVARIANT small
CONSTRAINT EndlessCount
ALIAS ModelAlias
CHECK_DEADLOCK FALSE
```

A file with no exports takes a shorter path. TLA-ts runs the file's top-level code, and an uncaught exception fails the check with exit code 1.

## The fast path and `JS.tla`

`JS.tla` is a JavaScript interpreter written in TLA+. It's in the package's `ecmascript` folder, and `ESRuntime` is built from it. It keeps objects on a heap, as a JavaScript engine does, so it can run code with shared objects, classes and promises. It's also the slow way to check a model.

Many models don't need the heap. A model does need it if two of its variables share an object, or if it catches errors or exports an async function.

If plain TLA+ values can hold the whole state, TLA-ts keeps it in one variable named `model`. It then translates your functions straight to TLA+ operators. `NativeStep2` above is the operator for `increment`. If an operator can't handle a call, that call runs through `JS.tla`.

A model that imports your code can take the fast path too. TLA-ts starts from the imported names the model uses, and follows the functions those call. The whole model runs on `JS.tla` if that code reaches any of these:

- A class, a `let`, or a constant that holds an object
- A function that its module reassigns
- A `Map`, a `catch`, a `Date`, a timer, a regular expression or an async function

Code that the model never reaches doesn't count. A `Map` at the top level of an imported file is fine if the model never uses it.

Both ways find the same states. The difference is time. [#2878](https://github.com/aidenybai/tla-ts/pull/2878) measured a model of 21,845 states that imports its functions from another file. It took 11.19 s on `JS.tla` and 2.07 s on the fast path.

You don't choose the path. To see which one a file took, look for `VARIABLE model` or `VARIABLE heap` in `ProgramCode`. If a run on the fast path reaches a state it can't hold, the CLI checks the file again on `JS.tla`.

## Checking the module

The checker is a port of TLC and of SANY, the TLA+ parser. A run prints each stage as it starts:

| Output line                                   | Stage                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------- |
| `Running breadth-first search Model-Checking` | Names the search mode, the seed and the number of workers                             |
| `Parsing file Counter.tla`                    | Parses the module and each module it extends                                          |
| `Semantic processing of module Counter`       | Resolves names and checks the module's meaning                                        |
| `Computing initial states...`                 | Evaluates the initial-state formula, then applies the actions to every state it finds |
| `4 states generated, 4 distinct states found` | Reports the counts when the search ends                                               |

The checker checks each invariant on each new state. At the first failure it stops and prints the trace from the initial state:

```text
Error: Invariant small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <increment line 807, col 14 to line 807, col 55 of module ProgramCode>
count = 1

State 3: <increment line 807, col 14 to line 807, col 55 of module ProgramCode>
count = 2

State 4: <increment line 807, col 14 to line 807, col 55 of module ProgramCode>
count = 3

4 states generated, 4 distinct states found, 0 states left on queue.
```

The exit code for this run is 12. `-workers <count>` spreads the search over worker threads.

## Proving a file

`tla tlapm Module.tla` runs a port of tlapm, the TLA+ proof manager. It has three stages:

1. It parses the module and turns each proof step into obligations.
2. It writes each obligation in the input language of a prover and sends it to that prover, which runs as a child process. The encoders live in `src/prover`: `smt`, `zenon`, `isabelle` and `ptl`.
3. It stores each result under `.tlacache` and reuses it on the next run.

`tla tlapm file.ts` adds a stage before these. It translates the TypeScript file to a TLA+ module and writes the proof of its invariants. It tries a direct translation first, where `count += 1` becomes `count' = count + 1`. If that doesn't cover the file, it proves the module that `compile` returns.

No stage starts a JVM. [Proving TLA+ and TypeScript](/docs/proving) lists the provers and shows how to install them.

## Next step

[Compatibility with TLC and tlapm](/docs/tlc-compatibility) covers how closely the ports follow the reference tools. [Benchmarks](/docs/benchmarks) has the timings against TLC.
