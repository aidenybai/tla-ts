<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/website/public/logo-dark.svg">
    <img src="packages/website/public/logo-light.svg" width="36" alt="" valign="middle" />
  </picture>
  TLA-ts
</h1>

[![version](https://img.shields.io/npm/v/tla?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/tla)
[![downloads](https://img.shields.io/npm/dt/tla-ts.svg?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/tla)

Formally verify TypeScript code with [TLA+](https://github.com/tlaplus/tlaplus).

Under the hood, TLA-ts is a transpiler that turns TypeScript/JavaScript into TLA+. It uses a 1:1 reimplementation of [TLC](https://github.com/tlaplus/tlaplus)/[TLAPM](https://proofs.tlapl.us) in TypeScript that runs 2× faster.

[Visit website](https://tla-ts.com)

## How it works

1. Run `npx tla [file].ts`.
2. TLA-ts transpiles TypeScript into TLA+.
3. TLA-ts model checks TypeScript code and finds violations.

Here, TLA-ts checks a counter:

```ts
// counter.ts
let count = 0;

export const increment = () => {
  count += 1;
};

export const small = () => count < 3;
```

TLA-ts transpiles it into this TLA+ module:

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

## Install

Paste this prompt into your coding agent:

```text
Read https://tla-ts.com/llms.txt, then use TLA-ts to formally verify the TypeScript code in this project. Show me each violation it finds with the steps that cause it, and ask before you change any code.
```

Or install it yourself:

```shell
npm install tla
```

You can also skip the install and run `npx tla [file].ts`.

## CLI

Pass a TypeScript file, a TLA+ spec, or a TLA+ module with proofs:

```shell
# transpile TypeScript to TLA+ and check it
npx tla counter.ts

# check a TLA+ spec
npx tla Counter.tla

# prove a TLA+ module, or the invariants of a TypeScript file
npx tla tlapm Module.tla
npx tla tlapm counter.ts
```

`tla tlapm` runs the provers on your machine, such as Z3 and Zenon. [Proving TLA+ and TypeScript](https://tla-ts.com/docs/proving) shows how to install them.

For a TLA+ spec, TLA-ts reads `Counter.cfg` from the same folder and takes TLC's options.

To check the same spec many times, compile it into a native executable. This needs [Bun](https://bun.com) 1.5.0 or later:

```shell
npx tla compile -out ./check-counter Counter.tla
./check-counter Counter.tla
```

`tla compile` checks the spec once to find the code to compile. Compile again after you change the spec, or the changed parts run slower.

Name a TypeScript model that's separate from your code `[name].tla.ts`, such as `counter.tla.ts`.

## Docs

The [docs](https://tla-ts.com/docs) cover everything TLA-ts does:

- [Check your first file](https://tla-ts.com/docs/quickstart) walks through one run and its failure
- [State and actions](https://tla-ts.com/docs/state-and-actions) covers `let` and `export`
- [Invariants and checks](https://tla-ts.com/docs/invariants) covers the checks you export
- [Types and bounds](https://tla-ts.com/docs/types-and-bounds) lists the values each type takes
- [Temporal properties](https://tla-ts.com/docs/temporal-properties) covers calls such as `TLA.always` and `TLA.fair`
- [CLI reference](https://tla-ts.com/docs/cli) lists every option and exit status
- [API reference](https://tla-ts.com/docs/api) covers `compile`, `check` and `prove`
- [Errors](https://tla-ts.com/docs/errors) lists the classes TLA-ts throws

## Benchmarks

Wall time on one worker, including JVM and Node startup. Each time is the median of 3 runs on an Apple M5 Max, and a run that took more than 90 s counts as a timeout. Every run that finished found the same number of distinct states.

| Spec                                                                                              | Distinct states |      TLC |   TLA-ts | Speedup |
| ------------------------------------------------------------------------------------------------- | --------------: | -------: | -------: | ------: |
| [Queue](packages/tla-ts/benchmarks/queue)                                                         |          44,044 |  0.466 s |  0.142 s |   3.28× |
| [Philosophers](packages/tla-ts/benchmarks/philosophers)                                           |         128,889 |  1.377 s |  0.184 s |   7.48× |
| [Commit](packages/tla-ts/benchmarks/commit)                                                       |         282,251 |  5.460 s |  0.251 s |   21.8× |
| [FastPaxos](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/SimplifiedFastPaxos)  |          25,617 | 29.950 s |  1.006 s |   29.8× |
| [GameOfLife](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/GameOfLife)          |          65,536 |  8.498 s |  0.557 s |   15.3× |
| [EWD840](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/ewd840)                  |         172,286 | 38.581 s |  2.087 s |   18.5× |
| [MCbtree](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/btree)                  |         374,727 | 32.085 s |  1.673 s |   19.2× |
| [MCBakery](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/Bakery-Boulangerie)    |         655,200 |  7.241 s |  1.685 s |   4.30× |
| [MCLamportMutex](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/lamport_mutex)   |         724,274 | 11.367 s |  1.842 s |   6.17× |
| [PaxosCommit](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/transaction_commit) |       1,321,761 |   > 90 s | 10.232 s | > 8.80× |

Wall time on 4 workers, measured the same way.

| Spec                                                                                              | Distinct states |      TLC |  TLA-ts | Speedup |
| ------------------------------------------------------------------------------------------------- | --------------: | -------: | ------: | ------: |
| [Queue](packages/tla-ts/benchmarks/queue)                                                         |          44,044 |  0.461 s | 0.142 s |   3.25× |
| [Philosophers](packages/tla-ts/benchmarks/philosophers)                                           |         128,889 |  0.868 s | 0.192 s |   4.52× |
| [Commit](packages/tla-ts/benchmarks/commit)                                                       |         282,251 |  2.135 s | 0.209 s |   10.2× |
| [FastPaxos](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/SimplifiedFastPaxos)  |          25,617 |  7.917 s | 0.952 s |   8.32× |
| [GameOfLife](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/GameOfLife)          |          65,536 |  2.653 s | 0.291 s |   9.12× |
| [EWD840](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/ewd840)                  |         172,286 | 12.343 s | 2.066 s |   5.97× |
| [MCbtree](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/btree)                  |         374,727 |  9.475 s | 1.152 s |   8.22× |
| [MCBakery](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/Bakery-Boulangerie)    |         655,200 |  4.875 s | 1.210 s |   4.03× |
| [MCLamportMutex](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/lamport_mutex)   |         724,274 |  3.995 s | 0.800 s |   4.99× |
| [PaxosCommit](https://github.com/tlaplus/Examples/tree/59fd4c8/specifications/transaction_commit) |       1,321,761 | 34.531 s | 3.187 s |   10.8× |

tlx, EveryState, Manyan and warpspec are faster than TLA-ts on some of these models. [Benchmarks](https://tla-ts.com/docs/benchmarks) compares all six checkers, with peak memory and versions.

## Development

The toolchain needs Bun 1.5.0 and Node 26. Bun installs packages and runs scripts. Node runs the tests and records the Node globals that tla-ts models. vite-plus runs the version in `.node-version` once you enable its managed mode with `vp env on node`.

```shell
bun install
bun run test
bun run dev
```

`bun run dev` starts the website in `packages/website`.

Run the conformance suite against TLC's recorded results:

```shell
bun run --cwd packages/tla-ts conformance:fetch
bun run --cwd packages/tla-ts conformance
```

Run the TLC and tlapm conformance suites in `packages/conformance` against the native executable:

```shell
bun run --cwd packages/tla-ts build:aot
bun run --cwd packages/conformance fetch-tlc
bun run --cwd packages/conformance fetch-tlapm
bun run --cwd packages/conformance conformance
```

Run every tracked JavaScript and TypeScript source/test file from the 100 selected npm packages at pinned upstream revisions:

```shell
bun run --cwd packages/conformance fetch-npm
bun run --cwd packages/conformance conformance:npm
```

Both commands accept `--package <name>`. Install each upstream project's dependencies before checking it. Results in `packages/conformance/.results/npm` include failure notes and incomplete export coverage. Known gaps are in `packages/conformance/npm-notes.json`. Checks use finite input domains and report thrown exceptions.

Check tla-ts's own source with tla-ts. Name files to check only those:

```shell
bun run --cwd packages/tla-ts self-check
bun run --cwd packages/tla-ts self-check src/tlc/summary.ts
```

Rerun the benchmarks with `TLA2TOOLS_JAR` set to the path of `tla2tools.jar`:

```shell
bun run --cwd packages/tla-ts bench
bun run --cwd packages/tla-ts bench:corpus
```

## License

MIT

Thanks to [Tierney Cyren](https://bnb.im/) for donating the `tla` package name.
