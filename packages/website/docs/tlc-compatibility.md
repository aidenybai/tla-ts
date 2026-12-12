# Compatibility with TLC and tlapm

TLA-ts aims to give the same results and print the same output as TLC, SANY and tlapm. This page shows where it differs on purpose, and how the project measures the match.

## What matches

`tla Spec.tla` reads the same `Spec.cfg` and takes TLC's command-line options. It prints TLC's messages, such as this line from a run of a three-state counter:

```text
4 states generated, 3 distinct states found, 0 states left on queue.
```

The banner names TLA-ts. It reads `TLC2 Version 0.0.21 (rev: tla-ts)`, and the next line reports the Node.js version.

You can also keep a Java-style command line. TLA-ts accepts the main class `tlc2.TLC`, with `-D`, `-X` and `-cp` options before it:

```shell
npx tla tlc2.TLC -config Four.cfg Counter
```

Put `-Dtla-ts.tlc=1.7.4` before the class name to reproduce TLC 1.7.4. The same form runs SANY's XML exporter with the main class `tla2sany.xml.XMLExporter`.

## Where TLA-ts differs on purpose

The project rule is to match the reference tool and never copy its bugs. Where the reference gives a wrong answer, crashes or hangs, TLA-ts gives the correct result. Each such place carries a one-line comment in the source that starts with `// Deviation from <tool>:`. The rule also asks for a test of each one.

Any other difference from the reference tool counts as a bug in TLA-ts.

You can list the deviations yourself:

```shell
grep -rn "Deviation from" packages/tla-ts/src
```

At the commit this page describes, that command prints 270 lines.

| Reference tool                             | Deviations |
| ------------------------------------------ | ---------: |
| TLC                                        |        166 |
| SANY, the TLA+ parser and semantic checker |         61 |
| Z3                                         |         32 |
| tlapm                                      |          7 |
| Zenon                                      |          1 |
| Isabelle                                   |          1 |
| Node and the bundled JavaScript spec       |          2 |

## Kinds of deviation

| Kind                | What the reference does                                                       | What TLA-ts does                                           |
| ------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Crash               | Leaks a Java exception such as `NullPointerException` or `ClassCastException` | Reports an error for the spec, or evaluates the expression |
| Wrong answer        | Evaluates an expression to the wrong value, or merges two things that differ  | Computes the correct value                                 |
| Wrong parse         | Rejects or misreads a module that the TLA+ grammar allows                     | Reads the module as the grammar does                       |
| Unsound proof rule  | Proves an obligation that is false                                            | Applies the sound rule                                     |
| Resource exhaustion | Runs out of memory                                                            | Avoids the allocation, for example by keeping a value lazy |

These comments are quoted from the source, one for each kind.

A crash, from `src/bags.ts`:

```ts
// Deviation from TLC: Bags#BagIn and Bags#CopiesIn read the null that toFcnRcd gives for a value that isn't a function and leak a NullPointerException, where tla-ts reports the argument as not a bag.
```

A wrong answer, from `src/evaluate.ts` and `src/state-graph.ts`:

```ts
// Deviation from TLC: it binds @ to the value of f[d], so @' reads the current state, not (f[d])' (tlaplus/tlaplus#1521).
// Deviation from TLC: it keys an edge by the XOR of its fingerprints, which merges distinct edges.
```

A wrong parse, from `src/parser.ts`:

```ts
// Deviation from SANY: TLAplusParser#belchDEF marks the definition at the first == it meets, so SANY rejects F[x \in LET y == 1 IN {y}] == x.
```

An unsound proof rule, from `src/prover/smt/simplify.ts` and `src/prover/zenon/tla/sets.ts`:

```ts
// Deviation from tlapm: it writes only the first inclusion, which proves false equalities.
// Deviation from Zenon: ext_tla.ml builds both subsets from the second set, which is unsound.
```

Resource exhaustion, from `src/evaluate.ts`:

```ts
// Deviation from TLC: toFcnRcd allocates the function before it evaluates the body and runs out of memory past the heap, where tla-ts keeps it lazy.
```

## How the match is measured

The repository holds conformance suites that compare TLA-ts with recorded results of the reference tools:

- `pnpm --filter tla conformance` runs the checker against TLC's recorded results.
- `pnpm --filter @tla-ts/conformance conformance` runs the TLC and tlapm suites in `packages/conformance` against the built CLI.
- `pnpm --filter @tla-ts/conformance conformance:npm` checks the source files of 100 npm packages at pinned revisions.

The README's benchmark section adds one claim about counts. TLC and TLA-ts report the same state counts on every model it times. Those models are 7 named specs and 542 conformance models, listed in [Benchmarks](/docs/benchmarks).

## Next step

Run your own spec with both tools and compare the `distinct states found` line. [Checking a TLA+ spec](/docs/checking-tla) shows the command, and [Contributing](/docs/contributing) shows how to run the suites.
