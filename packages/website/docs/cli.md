# CLI reference

The `tla` command checks TypeScript files and TLA+ specs, and proves both with `tla tlapm`. This page lists every command form, option and exit code.

## Command forms

| Form                                                                                                  | What it does                                                                |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `tla <file.ts>... [options]`                                                                          | Transpiles each TypeScript or JavaScript file to TLA+ and checks it         |
| `tla <Spec.tla>... [options]`                                                                         | Checks each TLA+ spec with the `Spec.cfg` next to it                        |
| `tla <directory> [options]`                                                                           | Checks a directory of TypeScript files as one service                       |
| `tla tlapm [options] <file>...`                                                                       | Proves the theorems of a TLA+ module or the invariants of a TypeScript file |
| `tla [<JVM option>]... tlc2.TLC <TLC option>... <Spec>`                                               | Checks a spec from a Java-style TLC command line                            |
| `tla [<JVM option>]... tla2sany.xml.XMLExporter [-I <directory>]... [-o] [-t] [-r] [-u] <Module.tla>` | Runs the port of SANY's XML exporter                                        |

The first three forms share one parser, and options can come before or after the files. These rules apply to the file arguments:

- A name that ends in `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs` or `.cjs` is a program.
- A directory is a service, unless a `.tla` file with the same name exists. [Separate models](/docs/separate-models) has an example.
- Any other name is a TLA+ spec. `tla Counter`, `tla Counter.tla` and `tla Counter.cfg` check the same spec.
- A quoted glob such as `'specs/*.tla'` expands to every match, in sorted order.

With more than one file, `tla` prints a `Checking <file>` line before each one. It exits with the first code that isn't 0.

`tla -h` and `tla -help` print TLC's usage text and exit with 1. `tla tlapm` without a module prints the `tla` usage and exits with 1.

## Options for a check

These options apply to TypeScript files and to TLA+ specs. The descriptions follow the usage text that `tla -h` prints.

| Option                             | Description                                                                                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-aril <num>`                      | Adjusts the seed for random simulation. The default is 0                                                                                                                            |
| `-checkpoint <minutes>`            | Sets the interval between checkpoints. The default is 30                                                                                                                            |
| `-config <file>`                   | Reads this configuration file. The default is `Spec.cfg`                                                                                                                            |
| `-continue`                        | Keeps running after an invariant violation                                                                                                                                          |
| `-coverage <minutes>`              | Collects coverage information at this interval                                                                                                                                      |
| `-deadlock`                        | Doesn't check for deadlocks                                                                                                                                                         |
| `-depth <num>`                     | Sets the depth of random simulation. The default is 100                                                                                                                             |
| `-dfid <num>`                      | Searches depth first with iterative deepening, from this depth                                                                                                                      |
| `-difftrace`                       | Prints only the differences between successive states of a trace                                                                                                                    |
| `-dump [<format>] <file>`          | Writes every reachable state to the file. A format that starts with `dot` writes the state graph                                                                                    |
| `-dumpTrace <format> <file>`       | Writes the error trace in the given format. The option can repeat                                                                                                                   |
| `-fp <N>`                          | Fingerprints states with the Nth polynomial of TLC's list                                                                                                                           |
| `-generate`                        | Runs in generate mode. It takes the same optional parameters as `-simulate`                                                                                                         |
| `-generateSpecTE`                  | Writes the trace exploration spec for a TypeScript file too. `nomonolith` may follow                                                                                                |
| `-inv <expr>`                      | Checks the given TLA+ formula as an invariant                                                                                                                                       |
| `-invlevel <n>`                    | Prints the first trace of length `n`                                                                                                                                                |
| `-lncheck <strategy>`              | Takes `default`, `final` or `off`. `final` checks liveness only on the complete state graph. `off` never looks for a cycle                                                          |
| `-loadTrace <format> <file>`       | Loads a trace to use as a constraint                                                                                                                                                |
| `-maxSetSize <num>`                | Sets the size of the largest set to enumerate. The default is 1000000                                                                                                               |
| `-messagesAsErrors <codes>`        | Treats the listed message codes as errors                                                                                                                                           |
| `-metadir <path>`                  | Stores metadata in this directory                                                                                                                                                   |
| `-noGenerateSpecTE`, `-noTE`       | Doesn't write the trace exploration spec of a failing TLA+ spec                                                                                                                     |
| `-noGenerateSpecTEBin`, `-noTEBin` | Doesn't write the binary trace file                                                                                                                                                 |
| `-nowarning`                       | Turns off all warnings                                                                                                                                                              |
| `-postCondition <mod!oper>`        | Evaluates the operator at the end of model checking                                                                                                                                 |
| `-recover <id>`                    | Recovers from the checkpoint with this id                                                                                                                                           |
| `-seed <num>`                      | Sets the seed for random simulation                                                                                                                                                 |
| `-simulate [file=X,num=Y]`         | Runs random simulation. `num` caps the number of traces. With `num`, `file` writes each trace to a file. It also takes `stats=basic`, `stats=full`, `sched=rl` and `sched=rlaction` |
| `-suppressMessages <codes>`        | Hides the listed message codes. It can't combine with `-nowarning`                                                                                                                  |
| `-teSpecOutDir <directory>`        | Writes the trace exploration spec to this directory                                                                                                                                 |
| `-terse`                           | Doesn't expand values in `Print` output                                                                                                                                             |
| `-tool`                            | Surrounds output with message codes                                                                                                                                                 |
| `-userFile <file>`                 | Logs the spec's printed output to this file                                                                                                                                         |
| `-view`                            | Applies the configuration's `VIEW` when printing states                                                                                                                             |
| `-workers <count>`                 | Sets the number of worker threads. The default is 1, or up to 4 for a large TypeScript program. `auto` uses every core                                                              |

The parser accepts these TLC options and ignores them: `-cleanup`, `-debug`, `-debugger`, `-fpbits <num>`, `-fpmem <num>`, `-gzip` and `-modelcheck`.

### Options TLA-ts adds

| Option           | Description                                                                                                                                                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-calls <num>`   | Sets the most calls of each function that run at once when TLA-ts checks a directory as a service. The default is 2                                                                                                              |
| `-checkDeadlock` | Checks the model of a TypeScript file for deadlocks. Without it, a TypeScript check doesn't report one                                                                                                                           |
| `-checkTypes`    | Checks each value against the parameter type, return type or cast that the TypeScript code writes for it, and fails where a value is outside its type. The status is 14 in an action and 10 in the check of an exported function |
| `-frame`         | Prints a short TLA+ module named `Frame` and its configuration before the check. It lists the state variables, actions and invariants of a TypeScript file                                                                       |
| `-github`        | Prints a GitHub Actions error annotation for each failure                                                                                                                                                                        |
| `-strictThrows`  | Fails a TypeScript check on every value an action or check throws, with status 14. Without it, only a `TypeError`, `RangeError` or `ReferenceError` from the engine fails the run                                                |
| `-shared`        | Checks several TypeScript files in grouped child processes. It applies with one worker and without `-inv` or `-postCondition`                                                                                                    |
| `--trace <file>` | Checks whether the spec allows the states that real code recorded in this file, instead of searching every state                                                                                                                 |

### Check a trace from real code

`--trace <file>` checks whether the spec allows a sequence of states that real code recorded. TLA-ts follows the trace instead of searching every state. It works for a `.tla.ts` model, a `.tla` spec, a service directory and a module with contracts:

```shell
npx tla lock.tla.ts --trace trace.ndjson
```

The file holds one step in JSON on each line, or a JSON array of steps. TLA-ts reads the file as an array if its first character is `[`:

```json
{ "holder": null }
{ "action": "acquire", "state": { "holder": "a" } }
{ "holder": null }
```

[Validate a trace](/docs/api#validate-a-trace) lists the forms of a step and how TLA-ts compares values. If the spec allows the trace, `tla` prints this line and exits with 0:

```text
The spec allows the trace: a behavior of the spec matches all of its 3 steps.
```

If the spec doesn't allow the trace, `tla` names the first step that doesn't fit and exits with 15. It then prints a behavior that matches the steps before it. Steps count from 0, so step 0 is `State 1` of that behavior:

```text
Error: No step of the spec leads from step 1 of the trace to step 2. The closest that the spec comes: release("a") reaches holder = Null.
Step 2 of the trace:
holder = 'b'
```

A state that violates an invariant exits with 12, as in a search. A trace file that TLA-ts can't read, or that names an unknown variable or action, exits with 255.

TLA-ts doesn't know where on the page a click happened. If a step of the trace can only match an event where a package in `node_modules` tests that position, `tla` exits with 75 and names the package, the property and the step. `typeof event.clientX` is such a test.

`--trace` takes one spec. It doesn't combine with `-simulate`, `-generate`, `-dfid` or `-dump`.

#### Trace a service

For [a directory checked as a service](/docs/separate-models#check-a-directory-as-a-service), a step can hold the variables that the check prints: `running`, `returned`, `openRequests` and those of each file, such as `store.stock`. Record one step when a call starts and one when a request finishes:

```json
{ "store.stock": 1, "running": [] }
{ "action": "shop_buy", "state": { "running": ["shop.buy()"] } }
{ "action": "CompleteRequest", "state": { "openRequests": ["sell"] } }
{ "store.stock": 0, "returned": ["shop.buy() returns TRUE"] }
```

If your trace runs more than 2 calls of a function at once, raise the limit with `-calls`. A trace check doesn't compare the results with a one-at-a-time order of the calls.

#### Trace a module with contracts

For a `.tla.ts` file that states contracts with `TLA.contract`, each step after the first is a call. TLA-ts evaluates the contract of the call on the recorded values, and it needs no prover:

```json
{ "count": 0 }
{ "action": "increment", "args": [4], "state": { "count": 4 } }
{ "action": "reset", "state": { "count": 0 } }
```

These are the keys of a call:

- **`action`**: the name of the function or of its contract.
- **`args`**: a list of the arguments, with `null` for a function. Leave it out if the function takes none.
- **`returns`** or **`throws`**: the result, or the name of the error's class. TLA-ts asks for one if the function returns a value and the contract reads how the call ended. If you leave both out for a function that returns nothing, the call returned.
- **`calls`**: how the call used the function it was given, as a list of `{ "args": [4], "returns": 7 }`.
- **`state`**: every variable of the module after the call.

Where the module declares a `bigint`, write a string that ends in `n`, such as `"5n"`.

A call that its contract doesn't allow exits with 15, and so does a first state that `Init` doesn't allow. A state that breaks an exported invariant exits with 12. You can leave out a field of `State` that no code holds. TLA-ts then says that it doesn't check that field.

## Options for `tla tlapm`

`tla tlapm` takes these options of tlapm, for TLA+ modules and for TypeScript files. Any other tlapm option stops the run with `tla tlapm does not support the tlapm option <option>` and exit code 1.

| Option                    | Description                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `--threads <num>`         | Sets how many provers run at once. The default is one for each core                                         |
| `--method <methods>`      | Sets the backends of a step that names none, such as `zenon,z3`                                             |
| `--solver <command>`      | Runs this command as the SMT solver                                                                         |
| `--smt-logic <logic>`     | Sets the SMT logic. The default is `UFNIA`                                                                  |
| `--stretch <factor>`      | Multiplies every time limit by the factor                                                                   |
| `-I <directory>`          | Adds a directory to the module search path. The option can repeat                                           |
| `-k`                      | Keeps going on backend failures                                                                             |
| `-N`                      | Doesn't run any backend                                                                                     |
| `--noproving`             | Doesn't prove, and reports stored results only                                                              |
| `--summary`               | Prints a summary of the module's theorems without proving                                                   |
| `--strict`                | Reports missing proofs, empty proof targets and failed obligations as errors                                |
| `--toolbox <start> <end>` | Runs in Toolbox mode on a range of lines                                                                    |
| `--line <num>`            | Proves the step on one line                                                                                 |
| `--printallobs`           | Prints obligations in every Toolbox message. TLA-ts supports it only with `-N` or `--summary`               |
| `--cache-dir <directory>` | Stores results in this directory. The default is `.tlacache`, or the `TLAPM_CACHE_DIR` environment variable |
| `--nofp`                  | Ignores stored results and overwrites them                                                                  |
| `--nofpl <start> <end>`   | Ignores stored results between two lines                                                                    |
| `--safefp`                | Checks tool versions before it uses a stored result                                                         |
| `--cleanfp`               | Erases the stored results before it starts                                                                  |
| `--usefp <file>`          | Loads stored results from this file                                                                         |
| `--noflatten`             | Doesn't flatten obligations                                                                                 |
| `--debug <flags>`         | Turns debugging flags on or off. The option can repeat                                                      |
| `--config`                | Prints the path of each installed prover and exits                                                          |
| `--version`               | Prints the tlapm revision that TLA-ts ports and exits                                                       |

## Exit codes of a check

| Code | Meaning                                                                                            |
| ---: | -------------------------------------------------------------------------------------------------- |
|    0 | The check found no error                                                                           |
|    1 | The command line is wrong, or a TypeScript script threw an uncaught exception                      |
|   10 | An assumption is violated, or a function throws an engine error in a TypeScript file without state |
|   11 | A deadlock is reached                                                                              |
|   12 | An invariant is violated                                                                           |
|   13 | A liveness or action property is violated, such as one that `TLA.always` states                    |
|   14 | An `Assert` is violated                                                                            |
|   15 | The spec doesn't allow the trace that `--trace` names                                              |
|   75 | Evaluating the spec failed, or TLA-ts can't call any export of a TypeScript file                   |
|   76 | Evaluating a safety property failed                                                                |
|   77 | Evaluating a liveness property failed                                                              |
|  150 | The spec doesn't parse                                                                             |
|  151 | The configuration doesn't parse or can't be read                                                   |
|  255 | Any other error                                                                                    |

## Exit codes of `tla tlapm`

| Code | Meaning                                                |
| ---: | ------------------------------------------------------ |
|    0 | The run finished without a failed obligation           |
|    1 | An option isn't supported, or no module is named       |
|    2 | An option is unknown or has a bad argument             |
|    3 | An obligation failed, or the run stopped on an error   |
|   10 | With `--strict`, an obligation failed                  |
|   11 | With `--strict`, a proof is missing or omitted         |
|   12 | With `--strict`, the selected lines hold no obligation |

To see these options in a run, start with [Checking a TLA+ spec](/docs/checking-tla) or [Proving TLA+ and TypeScript](/docs/proving).
