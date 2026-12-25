# API reference

The `tla` package exports six functions: `compile`, `check`, `prove`, `parseModule`, `parseConfig` and `formatValue`. This page lists their options and result types, with a script you can run.

## A script that compiles and checks

This script transpiles a TypeScript counter to TLA+, checks it, and prints the violation. Save it as `example.mjs` in a project where you ran `npm install tla`:

```ts
import { check, compile, formatValue } from "tla";

const source = `let count = 0;

export const increment = () => {
  count += 1;
};

export const small = () => count < 3;
`;

const spec = await compile({ source, fileName: "counter.ts" });
const result = await check(spec);

console.log(result.status);
console.log(result.violation?.name);
for (const step of result.violation?.trace ?? []) {
  console.log(step.action, formatValue(step.state.count));
}
console.log(result.generatedStates, result.distinctStates, result.depth);
```

```shell
node example.mjs
```

```text
invariant-violation
small
undefined 0
increment 1
increment 2
increment 3
4 4 4
```

The first step of a trace is the initial state, so its `action` is `undefined`.

## `compile`

`compile(options)` transpiles a TypeScript file and returns a promise of a `CompiledSpec`. Pass the result to `check` or `prove`.

| Option      | Description                                                                   |
| ----------- | ----------------------------------------------------------------------------- |
| `source`    | The text of the TypeScript file                                               |
| `fileName`  | The path of the file. Imports resolve from it                                 |
| `libraries` | TypeScript's built-in `lib.*.d.ts` files by name. Pass them only in a browser |

| `CompiledSpec` field | Description                                          |
| -------------------- | ---------------------------------------------------- |
| `name`               | The name of the TLA+ module                          |
| `source`             | The TLA+ module                                      |
| `config`             | The TLC configuration                                |
| `loadModule`         | Returns the source of a module that `source` imports |

`compile` runs in Node only. Outside Node it throws an error with the message `tla-ts can't compile TypeScript outside Node yet`.

## `check`

`check(options)` model checks a TLA+ module and returns a promise of a `CheckResult`. It runs one check at a time, so a callback must not start another check.

| Option                  | Description                                                                 |
| ----------------------- | --------------------------------------------------------------------------- |
| `source`                | The TLA+ module, as text or as a parsed `Module`                            |
| `config`                | A TLC configuration, as text or as a `ModelConfig`                          |
| `loadModule`            | Returns the source of an imported module                                    |
| `loadFunctions`         | Returns the JavaScript functions that replace a module's operators          |
| `workers`               | The number of worker threads. Defaults to 1                                 |
| `onPrint`               | Receives each line the check prints. Defaults to `console.log`              |
| `onProgress`            | Receives a `CheckProgress` event as the check runs                          |
| `isContinued`           | TLC's `-continue`. Reports each violation through `onProgress` and goes on  |
| `livenessCheck`         | TLC's `-lncheck`. Takes `"default"`, `"final"` or `"off"`                   |
| `maxSetSize`            | TLC's `-maxSetSize`. The most elements the check enumerates into a set      |
| `isViewPrinted`         | TLC's `-view`. Prints each state as the value of the configuration's `VIEW` |
| `isLazyValueExpanded`   | `false` for TLC's `-terse`                                                  |
| `fingerprintPolynomial` | TLC's `-fp`. The index of the polynomial that fingerprints states           |
| `coverage`              | TLC's `-coverage`, in minutes                                               |

`CheckOptions` has more fields for TLC's other options. Each one carries a one-line comment in the package's type declarations.

| `CheckResult` field | Description                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `status`            | A `CheckStatus`, listed below                                                            |
| `violation`         | The `Violation`, or `undefined`                                                          |
| `failure`           | An `EvaluationFailure` when evaluating the spec failed during the search, or `undefined` |
| `generatedStates`   | The number of states generated                                                           |
| `distinctStates`    | The number of distinct states found                                                      |
| `queuedStates`      | The number of states left on the queue                                                   |
| `depth`             | The depth of the search                                                                  |

`CheckStatus` is one of these strings:

- `"success"`
- `"assumption-violation"`
- `"invariant-violation"`
- `"property-violation"`
- `"liveness-violation"`
- `"postcondition-violation"`
- `"periodic-violation"`
- `"deadlock"`
- `"error"`

A `Violation` has a `name`, a `trace` and a `loopStart`. Each `TraceStep` of the trace has these fields:

| `TraceStep` field | Description                                                                     |
| ----------------- | ------------------------------------------------------------------------------- |
| `action`          | The name of the action that took the step, or `undefined` for the initial state |
| `label`           | TLC's name, parameters and location for the action                              |
| `state`           | The value of each variable after the step                                       |

## `prove`

`prove(options)` checks the proofs of a TLA+ module and returns a promise of a `ProveResult`. It runs the provers installed on your machine, and [Proving TLA+ and TypeScript](/docs/proving) shows how to install them.

Pass it a `CompiledSpec` to prove the invariants of a TypeScript file:

```ts
const result = await prove(await compile({ source, fileName: "deposit.ts" }));
```

| Option         | Description                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `source`       | The TLA+ module                                                                                                            |
| `loadModule`   | Returns the source of an imported module                                                                                   |
| `onObligation` | Receives each obligation as soon as it's decided                                                                           |
| `workers`      | How many provers run at once. Defaults to the number of cores                                                              |
| `backends`     | The provers for a step that names none, or `"tlapm"` to run an installed tlapm. Defaults to `["smt", "zenon", "isabelle"]` |
| `cache`        | The directory that keeps results for the next run, or `false` to keep none. Defaults to `.tla-proofs`                      |
| `signal`       | An `AbortSignal` that stops the run                                                                                        |

A `ProveResult` has three fields: `obligations`, `missingProofCount` and `omittedProofCount`. Each obligation has an `id`, a `location`, a `text` and a `status`.

| `status`        | Extra field                          |
| --------------- | ------------------------------------ |
| `"proved"`      | `prover`, the backend that proved it |
| `"trivial"`     | None                                 |
| `"failed"`      | `reason`                             |
| `"unsupported"` | `reason`                             |

[Proving TLA+ and TypeScript](/docs/proving) shows each status on a real module.

## `parseModule` and `parseConfig`

`parseModule(source)` parses a TLA+ module and returns a `Module`. `parseConfig(source)` parses a TLC configuration and returns a `ModelConfig`. With the `Counter` module and configuration from [Checking a TLA+ spec](/docs/checking-tla):

```ts
console.log(parseModule(source).name);
console.log(parseConfig(config).invariants);
```

```text
Counter
[ 'Small' ]
```

A `ModelConfig` holds the configuration as data. Its fields include `init`, `next`, `specification`, `invariants`, `properties`, `constraints`, `constants` and `checkDeadlock`. You can change it and pass it to `check`:

```ts
const config = parseConfig(configSource);
config.invariants.push("TypeOK");
await check({ source, config });
```

## `formatValue`

`formatValue(value)` prints a `Value` from a trace as TLA+ text. The script at the top of this page prints each `count` with it.

## Errors

The functions throw the classes in [Errors](/docs/errors). `check` throws when the module or the configuration is invalid. When evaluation fails during the search, it returns a result with the status `"error"`.
