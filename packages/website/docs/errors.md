# Errors

The `tla` package exports five error classes. This page says when the API throws each one, with a real message for each.

## The classes

Every class extends `TlaError`, which extends JavaScript's `Error`. Each error sets `name` to its class name.

| Error                 | Thrown when                                     |
| --------------------- | ----------------------------------------------- |
| `TlaError`            | Any of the errors below                         |
| `TlaSyntaxError`      | The module doesn't parse                        |
| `TlaConfigError`      | The configuration is invalid                    |
| `TlaEvaluationError`  | Evaluating the spec fails                       |
| `TlaUnsupportedError` | The spec or call uses something TLA-ts can't do |

Catch `TlaError` to handle all of them:

```ts
import { check, TlaConfigError, TlaError } from "tla";

try {
  await check({ source, config });
} catch (error) {
  if (error instanceof TlaConfigError) console.error("Fix the configuration:", error.message);
  else if (error instanceof TlaError) console.error(error.name, error.message);
  else throw error;
}
```

## `TlaSyntaxError`

`parseModule`, `check` and `prove` throw a `TlaSyntaxError` for a module that doesn't parse. This call leaves a definition without a body:

```ts
parseModule("---- MODULE Bad ----\nInit == count =\n====");
```

```text
Unexpected "====" at line 3, column 1
```

`check` also throws it for a module that parses but fails semantic analysis. A module `M` whose `Init` reads an undeclared `y` gives this message:

```text
line 3, col 9 to line 3, col 9 of module M

Unknown operator: `y'.
```

A module that extends a module `Nope`, which `loadModule` doesn't return, gives this one:

```text
In module M

Cannot find source file for module Nope imported in module M.
```

## `TlaConfigError`

`parseConfig` throws a `TlaConfigError` for text that isn't a TLC configuration:

```ts
parseConfig("CHECK_DEADLOCK maybe");
```

```text
TLC found an error in the configuration file at line 1
It was expecting TRUE or FALSE, but did not find it.
```

`check` throws it when the configuration names something the module lacks. With `INVARIANT Missing` and no definition of `Missing`:

```text
The invariant Missing specified in the configuration file
is not defined in the specification.
```

## `TlaEvaluationError`

`check` throws a `TlaEvaluationError` when it can't start the search. A configuration with `INIT Init` and no `NEXT` gives this message:

```text
No next state actions defined to generate successor states from.
```

An evaluation that fails during the search doesn't throw. `check` returns a result with the status `"error"`, and `result.failure.message` holds the text. A TypeScript invariant that reads an undeclared `missing` returns this `failure.message`:

```text
The first argument of Assert evaluated to FALSE; the second argument was:
"missing is not defined"
```

## `TlaUnsupportedError`

TLA-ts throws a `TlaUnsupportedError` for a feature it doesn't implement. The runs for this page didn't produce one. One message in the source, for an open option of the `IOUtils` module's `Serialize`, reads:

```text
IOUtils!Serialize does not support DELETE_ON_CLOSE
```

## Errors with other names

The package throws subclasses of `TlaError` that it doesn't export. Their `name` differs, and `instanceof TlaError` is still `true`. Three of them came up in the runs for this page.

`compile` throws an error named `TlaTypeScriptError` for a file the TypeScript parser rejects. The source `let count = ;` gives this message:

```text
counter.ts:1:13 Expression expected.
```

`prove` throws the same error for a TypeScript file it can't prove, such as one without a top-level `let`:

```text
counter.ts:1:1 tla-ts finds no state to prove: declare the state with a top-level let
```

`prove` throws an error named `TlaProofError` for a module that doesn't parse:

```text
Could not parse "Bad.tla" successfully.
```

`prove` throws an error named `TlaMissingBackendError` if its `backends` option names a prover that isn't installed:

```text
Zenon is not installed. It comes with TLAPS: get TLAPS from https://github.com/tlaplus/tlapm/releases and put tlapm on the PATH.
```

## Exit codes in the CLI

The `tla` command maps an error to an exit code by its class, unless the error already carries a code.

| Error                | Exit code |
| -------------------- | --------: |
| `TlaSyntaxError`     |       150 |
| `TlaConfigError`     |       151 |
| `TlaEvaluationError` |        75 |
| Any other `TlaError` |       255 |

The [CLI reference](/docs/cli) lists every exit code, including the ones for violations.
