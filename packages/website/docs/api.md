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
| `trace`                 | States that real code recorded. The check follows them instead of searching |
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
| `mismatch`          | The first step that the spec doesn't allow, with the status `"trace-mismatch"`           |
| `generatedStates`   | The number of states generated                                                           |
| `distinctStates`    | The number of distinct states found                                                      |
| `queuedStates`      | The number of states left on the queue                                                   |
| `depth`             | The depth of the search                                                                  |
| `callLimits`        | The functions whose further waiting calls a success left out, each with its limit        |

`CheckStatus` is one of these strings:

- `"success"`
- `"assumption-violation"`
- `"invariant-violation"`
- `"property-violation"`
- `"liveness-violation"`
- `"postcondition-violation"`
- `"periodic-violation"`
- `"trace-mismatch"`
- `"deadlock"`
- `"error"`

A `Violation` has a `name`, a `trace` and a `loopStart`. Each `TraceStep` of the trace has these fields:

| `TraceStep` field | Description                                                                     |
| ----------------- | ------------------------------------------------------------------------------- |
| `action`          | The name of the action that took the step, or `undefined` for the initial state |
| `label`           | TLC's name, parameters and location for the action                              |
| `state`           | The value of each variable after the step                                       |

### Validate a trace

A model that is separate from your code can drift from it, and a violation of that model may then never happen in the code. To find out, record states from the real code and pass them as `trace`. The check then answers whether the spec allows that sequence of states.

This script checks two steps of a lock. The second one grants the lock while another client holds it:

```ts
import { check, compile } from "tla";

const source = `let holder: "a" | "b" | null = null;

export const acquire = (client: "a" | "b") => {
  if (holder !== null) return;
  holder = client;
};

export const release = (client: "a" | "b") => {
  if (holder !== client) return;
  holder = null;
};
`;

const spec = await compile({ source, fileName: "lock.tla.ts" });
const states = [
  { holder: null },
  { action: "acquire", state: { holder: "a" } },
  { action: "acquire", state: { holder: "b" } },
];
const result = await check({ ...spec, trace: states });

console.log(result.status, result.mismatch?.step);
console.log(result.mismatch?.message);
```

```text
trace-mismatch 2
The action acquire doesn't lead from step 1 of the trace to step 2. The closest that the spec comes: acquire("a") keeps holder = "a".
```

A step has one of two forms:

- **A state**: an object whose keys are variables of the spec, such as `{ holder: "a" }`.
- **A state with an action**: `{ state, action }`, where both keys are optional. `action` is a name such as `acquire`, or a name with its arguments such as `acquire("a")`.

TLA-ts reads a step as a state if every key is a variable of the spec. A spec can therefore have a variable named `state` or `action`. In a spec with both, every step is a state. A key that isn't a variable makes `check` throw a `TlaError` whose `name` is `TlaTraceError`.

These rules decide whether the spec allows a trace:

- A step constrains only the variables it holds. Leave out a variable that you can't observe.
- A TypeScript model has the variables that its own file declares at the top level and its exports use. It also has the variables that it uses from the files it imports, outside `node_modules`. Name one after its file, as in `{ "store.stock": 1 }` for `stock` in `store.ts`.
- Step 0 must match an initial state, so it can't name an action.
- Each later step matches one step of the spec. Record a state after every action, because TLA-ts doesn't fill in steps between two records.
- A step without an action can also leave every variable as it was.
- A step with an action must be a step of that action. In a TypeScript model, a call that returns early also matches if the state stays the same.
- Where several states match a step, TLA-ts follows all of them.

The check reports the first of these that it finds:

- `"trace-mismatch"` if no state of the spec matches a step. `mismatch` has the index of the `step` from 0, the `reason`, the observed `state` and `action`, a `message`, and a `trace` that matches the steps before it. The `reason` is `"initial-state"`, `"transition"` or `"action"`.
- `"invariant-violation"` if a state that matches the trace so far violates an invariant. The `trace` of the violation has one state for each step.
- `"error"` if evaluating the spec fails, as in a search.

A trace check doesn't look for deadlocks and doesn't check temporal properties or postconditions. It ignores constraints, because they limit the search and not the spec.

This is how TLA-ts compares a JavaScript value with a value of the spec:

| JavaScript value       | Values of the spec that match                                               |
| ---------------------- | --------------------------------------------------------------------------- |
| Array                  | A sequence with the same elements in order, or a set with the same elements |
| `Set`                  | A set with the same elements                                                |
| Object                 | A record or function with the same keys                                     |
| `Map`                  | A record or function with the same keys                                     |
| `null`                 | The model value `Null`                                                      |
| `undefined`, or no key | The model value `Undefined`                                                 |
| String                 | The same string, or a model value with that name                            |
| Other primitives       | The same value                                                              |

`JSON.stringify` writes a `Set` or a `Map` as `{}`, so write a `Set` as an array and a `Map` as an object in a trace file.

A trace of a TypeScript model shows some values as text, such as `"1.5"` for the number `1.5` and `"3n"` for a `BigInt`. The comparison reads the value in the program instead. The number `1.5` therefore matches `1.5`, and the string `"1.5"` doesn't. JSON has no `BigInt`, so leave a variable that holds one out of a trace file.

No recorded value matches an object that holds more than its keys show, such as a `Date`, a `RegExp`, a `Promise` or an instance with a `#private` field. Leave out a variable that holds one. The message of a mismatch names the kind of object.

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
