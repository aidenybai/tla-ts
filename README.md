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
- [Temporal properties](https://tla-ts.com/docs/temporal-properties) covers tags such as `@always` and `@fair`
- [CLI reference](https://tla-ts.com/docs/cli) lists every option and exit status
- [API reference](https://tla-ts.com/docs/api) covers `compile`, `check` and `prove`
- [Errors](https://tla-ts.com/docs/errors) lists the classes TLA-ts throws

## Benchmarks

Wall time on one worker, including JVM and Node startup. Both checkers report the same state counts on every model.

| Spec                                                           | Distinct states |     TLC |  TLA-ts | Speedup |
| -------------------------------------------------------------- | --------------: | ------: | ------: | ------: |
| [Two-phase commit](packages/tla-ts/benchmarks/commit)          |         282,251 |  4.32 s |  2.01 s |    2.2× |
| [Dining philosophers](packages/tla-ts/benchmarks/philosophers) |         128,889 |  1.06 s |  0.71 s |    1.5× |
| [Bounded queue](packages/tla-ts/benchmarks/queue)              |          44,044 |  0.37 s |  0.17 s |    2.2× |
| 542 conformance models                                         |                 | 986.6 s | 403.3 s |    2.4× |

Wall time on 8 workers, also including startup. Each time is the median of 3 runs on an Apple M4 Pro.

| Spec                                                                                                                  | Distinct states |     TLC | TLA-ts | Speedup |
| --------------------------------------------------------------------------------------------------------------------- | --------------: | ------: | -----: | ------: |
| [Raft with reconfiguration](https://github.com/will62794/tla-web/blob/8193eb0/specs/RaftWithReconfigSingleServer.tla) |         298,493 | 10.50 s | 8.96 s |    1.2× |
| [Sailfish](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/dag-consensus)                             |         109,604 |  4.34 s | 4.07 s |    1.1× |
| [Fast Paxos](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/SimplifiedFastPaxos)                     |          25,617 |  3.91 s | 2.57 s |    1.5× |
| [Buffered random access file](https://github.com/tlaplus/Examples/tree/0cab2b3/specifications/braf)                   |           3,316 |  4.70 s | 3.61 s |    1.3× |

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
