<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/website/public/logo-dark.svg">
    <img src="packages/website/public/logo-light.svg" width="36" alt="" valign="middle" />
  </picture>
  TLA-ts
</h1>

[![version](https://img.shields.io/npm/v/tla?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/tla)
[![downloads](https://img.shields.io/npm/dt/tla.svg?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/tla-ts)

Formally verify TypeScript code with [TLA+](https://github.com/tlaplus/tlaplus).

Under the hood, TLA-ts is a transpiler that turns TypeScript/JavaScript into TLA+. It uses a 1:1 reimplementation of [TLC](https://github.com/tlaplus/tlaplus)/[TLAPM](https://proofs.tlapl.us) in TypeScript that runs 2× faster.

[View playground](https://tla-ts.com)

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

# prove a TLA+ module with TLAPM
npx tla tlapm Module.tla
```

For a TLA+ spec, TLA-ts reads `Counter.cfg` from the same folder and takes TLC's options.

## API

Start here to learn how to write a file that TLA-ts can check. You write a small bank, and TLA-ts finds a bug in it. The file you check is called a model. It's a normal TypeScript file, and you don't import anything from TLA-ts.

### Write the model

Create `bank.tla.ts` with two accounts, a way to move money, and a rule that no account goes below zero:

```ts
// bank.tla.ts
type Account = "alice" | "bob";

let balances: Record<Account, number> = { alice: 2, bob: 2 };

export const transfer = (from: Account, to: Account, amount: 1 | 2) => {
  balances[from] -= amount;
  balances[to] += amount;
};

export const noOverdraft = () => balances.alice >= 0 && balances.bob >= 0;
```

TLA-ts reads three things from this file:

| In the file                                                    | What TLA-ts does with it                                                            |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A top-level `let`                                              | Tracks it as state                                                                  |
| An exported function that changes state                        | Calls it from every state it finds, with every value that the parameter types allow |
| An exported function with no parameters that returns a boolean | Calls it in every state it finds, and stops when it returns `false`                 |

TLA-ts calls the functions that change state actions. Here, it tries both accounts for `from` and for `to`, and both amounts.

### Run it

Run the file:

```shell
npx tla bank.tla.ts
```

TLA-ts reports the broken rule and the steps that broke it:

```tla
Error: Invariant noOverdraft is violated.
State 1: <Initial predicate>
balances = [alice |-> 2, bob |-> 2]
State 2: <transfer("bob","alice",1)>
balances = [alice |-> 3, bob |-> 1]
State 3: <transfer("bob","alice",2)>
balances = [alice |-> 5, bob |-> -1]
```

Bob sends 1, then sends 2, and ends at -1. The real output is longer. It also names a line of the compiled TLA+ for each step.

### Fix the bug with an early return

The bug is that `transfer` moves money the sender doesn't have. Return early when the sender can't pay:

```ts
export const transfer = (from: Account, to: Account, amount: 1 | 2) => {
  if (balances[from] < amount) return;
  balances[from] -= amount;
  balances[to] += amount;
};
```

TLA-ts ignores a call that returns without changing the state. Run `npx tla bank.tla.ts` again, and it passes in all 5 states the bank can reach.

TLA-ts also reports a deadlock, which is a state where no action can change anything. If your program is meant to finish, add `@terminating` or `@noDeadlock`. The table of tags below explains both.

### Check a rule with `throw`

Export a function that returns something other than a boolean, and TLA-ts calls it in every state. If it throws, the check fails with the error's message:

```ts
export const getTotal = () => {
  const total = balances.alice + balances.bob;
  if (total !== 4) throw new Error(`total is ${total}`);
  return total;
};
```

### Use types to choose the values TLA-ts tries

TLA-ts tries every value of a parameter's type, so a smaller type makes a shorter check:

| Type                         | Values TLA-ts tries       |
| ---------------------------- | ------------------------- |
| A union of literals          | Each literal              |
| `boolean`                    | `true` and `false`        |
| `number`                     | The integers from -3 to 3 |
| `string`                     | `""`, `"a"` and `"b"`     |
| `T[]`                        | Every array up to 3 long  |
| An object or a tuple of them | Every combination         |

TLA-ts limits `number`, `string` and arrays so that the check can finish. To check other values, list them in a union, as `amount: 1 | 2` does.

Types choose the starting state too. If you leave a top-level `let` without a value, as in `let bit: 0 | 1;`, TLA-ts starts from every value of the type.

### Add tags for rules that TypeScript can't express

Some rules are about time, such as "the count reaches 4 in the end". Write these as JSDoc tags above a function. TLA-ts stops if you misspell a tag.

| Tag                    | Put it on                        | What it does                                                    |
| ---------------------- | -------------------------------- | --------------------------------------------------------------- |
| `@initially`           | A boolean function               | Starts only from states where it returns `true`                 |
| `@always`              | A boolean function of `before`   | Checks that it returns `true` for every step                    |
| `@eventually`          | A boolean function               | Checks that it returns `true` at some point                     |
| `@alwaysEventually`    | A boolean function               | Checks that it keeps returning `true` again, forever            |
| `@eventuallyAlways`    | A boolean function               | Checks that from some point on, it returns `true` forever       |
| `@leadsTo other`       | A boolean function               | Checks that after it returns `true`, `other` returns `true` too |
| `@fair`, `@strongFair` | An action                        | Ignores runs that could call it forever but never do            |
| `@terminating`         | A boolean function               | Lets the program stop in states where it returns `true`         |
| `@noDeadlock`          | Any top-level statement          | Lets the program stop in any state                              |
| `@constraint`          | A boolean function               | Doesn't search past states where it returns `false`             |
| `@actionConstraint`    | A boolean function of `before`   | Skips steps where it returns `false`                            |
| `@assume`              | A boolean function               | Checks it once, before the search                               |
| `@postcondition`       | A boolean function               | Checks it once, after the search                                |
| `@view`                | One function                     | Treats two states as one when it returns the same value         |
| `@symmetric`           | A type that's a union of strings | Treats two states as one when they only swap these strings      |

A function tagged `@always` or `@actionConstraint` takes one parameter, `before`. It holds the state before the step, and the variables hold the state after it:

```ts
// steps.tla.ts
/** @noDeadlock */
let count = 0;

/** @fair */
export const step = (by: 1 | 2) => {
  if (count < 4) count += by;
};

/** @always */
export const neverDecreases = (before: { count: number }) => count >= before.count;

/** @eventually */
export const isDone = () => count >= 4;
```

This check passes. If you remove `@fair`, `isDone` fails. TLA-ts shows a run that reaches `count = 3` and then never calls `step` again.

### Name a separate model `[name].tla.ts`

You can write a model in its own file, apart from the code it describes. Name that file `[name].tla.ts`, such as `bank.tla.ts`.

### `compile`

```ts
const spec = await compile({ source, fileName: "counter.ts" });
const result = await check(spec);
```

| Option      | Description                                                                   |
| ----------- | ----------------------------------------------------------------------------- |
| `source`    | The text of the TypeScript file                                               |
| `fileName`  | The path of the file. Imports resolve from it                                 |
| `libraries` | TypeScript's built-in `lib.*.d.ts` files by name. Pass them only in a browser |

`compile` runs in Node only. In a browser it throws a `TlaTypeScriptError`.

### `check`

```ts
const result = await check({ source, config });
result.status; // "success", "deadlock", "invariant-violation", ...
result.violation?.trace;
```

| Option       | Description                                 |
| ------------ | ------------------------------------------- |
| `source`     | The TLA+ module                             |
| `config`     | A TLC configuration                         |
| `loadModule` | Returns the source of an imported module    |
| `workers`    | The number of worker threads. Defaults to 1 |

### `prove`

```ts
const result = await prove({ source });
result.obligations[0].status; // "proved", "trivial", "failed", or "unsupported"
```

| Option         | Description                                      |
| -------------- | ------------------------------------------------ |
| `source`       | The TLA+ module                                  |
| `loadModule`   | Returns the source of an imported module         |
| `onObligation` | Receives each obligation as soon as it's decided |
| `workers`      | The number of worker threads. Defaults to 1      |

### `parseModule`

```ts
const module = parseModule(source);
module.name; // "Spec"
module.definitions;
```

### `parseConfig`

```ts
const config = parseConfig(configSource);
config.invariants.push("TypeOK");
await check({ source, config });
```

### `formatValue`

```ts
const step = result.violation.trace[0];
formatValue(step.state.queue); // "<<1, 2>>"
```

### Errors

| Error                 | Thrown when                                     |
| --------------------- | ----------------------------------------------- |
| `TlaError`            | Any of the errors below                         |
| `TlaSyntaxError`      | The module doesn't parse                        |
| `TlaConfigError`      | The configuration is invalid                    |
| `TlaEvaluationError`  | Evaluating the spec fails                       |
| `TlaUnsupportedError` | The spec or call uses something TLA-ts can't do |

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

The toolchain needs Node 26. vite-plus runs the version in `.node-version` once you enable its managed mode with `vp env on node`.

```shell
pnpm install
pnpm test
pnpm dev
```

`pnpm dev` starts the website in `packages/website`.

Run the conformance suite against TLC's recorded results:

```shell
pnpm --filter tla conformance:fetch
pnpm --filter tla conformance
```

Run the TLC and tlapm conformance suites in `packages/conformance` against the built CLI:

```shell
pnpm build
pnpm --filter @tla-ts/conformance fetch-tlc
pnpm --filter @tla-ts/conformance fetch-tlapm
pnpm --filter @tla-ts/conformance conformance
```

Rerun the benchmarks with `TLA2TOOLS_JAR` set to the path of `tla2tools.jar`:

```shell
pnpm --filter tla bench
pnpm --filter tla bench:corpus
```

## License

MIT
