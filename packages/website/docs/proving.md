# Proving TLA+ and TypeScript

Run `npx tla tlapm Module.tla` to check the proofs in a TLA+ module. Run `npx tla tlapm file.ts` to prove the invariants of a TypeScript file. This page installs the provers, proves one example of each, and lists the statuses and backends.

## What a proof check does

A model check visits the states of one finite model. A proof covers every value of the constants and every state. TLA-ts ports tlapm, the TLA+ proof manager, to TypeScript and runs the same provers as tlapm.

`tla tlapm` splits each proof into obligations. An obligation is one formula that a backend has to show from the facts the proof step cites. A backend is a prover that decides an obligation. Each backend is a program on your machine. `tla tlapm` keeps Z3 and cvc5 running and sends them one obligation after another. It starts every other backend anew for each obligation.

## Install the provers

Download the TLA+ Proof System (TLAPS) from its [releases page](https://github.com/tlaplus/tlapm/releases) and put its `bin` directory on your `PATH`. This command downloads the Linux build for x86-64:

```shell
curl -L https://github.com/tlaplus/tlapm/releases/download/1.6.0-pre/tlapm-1.6.0-pre-x86_64-linux-gnu.tar.gz | tar -xz
export PATH="$PWD/tlapm/bin:$PATH"
```

TLAPS includes Z3, Zenon, Isabelle and LS4, the four provers that the examples below need. Print the path of each prover that TLA-ts finds:

```shell
npx tla tlapm --config
```

TLA-ts looks in the directory of the `tlapm` on your `PATH` first, then in the other directories of your `PATH`.

## Prove an invariant

Save this module as `Counter.tla`. The theorem says that `count` stays a natural number forever, where the counter has no upper limit:

```tla
---- MODULE Counter ----
EXTENDS Naturals, TLAPS

VARIABLE count

Init == count = 0

Next == count' = count + 1

Spec == Init /\ [][Next]_count

TypeOK == count \in Nat

THEOREM Spec => []TypeOK
<1>1. Init => TypeOK
  BY DEF Init, TypeOK
<1>2. TypeOK /\ [Next]_count => TypeOK'
  BY DEF TypeOK, Next
<1>3. QED
  BY <1>1, <1>2, PTL DEF Spec
====
```

Run the prover. `--threads 1` runs one prover at a time. Without the option, `tla tlapm` runs one prover for each core.

```shell
npx tla tlapm --threads 1 Counter.tla
```

```text
(* created new ".tlacache/Counter.tlaps/Counter.thy" *)
(* fingerprints written in ".tlacache/Counter.tlaps/fingerprints" *)
File "./Counter.tla", line 1, character 1 to line 21, character 4:
[INFO]: All 6 obligations proved.
```

The exit code is 0. The run stores each result in `.tlacache` in the current folder. The next run starts with `(* loading fingerprints in ".tlacache/Counter.tlaps/fingerprints" *)` and reuses the results. Pass `--cache-dir <directory>` to store them somewhere else.

## Break the proof

Copy the module to `Wrong.tla`, rename it to `Wrong`, and change the invariant to one that a step can break:

```tla
TypeOK == count < 3
```

```shell
npx tla tlapm --threads 1 Wrong.tla
```

```text
Zenon error: exhausted search space without finding a proof
(* created new ".tlacache/Wrong.tlaps/Wrong.thy" *)
(* fingerprints written in ".tlacache/Wrong.tlaps/fingerprints" *)
File "./Wrong.tla", line 18, characters 3-4:
[ERROR]: Could not prove or check:
           ASSUME NEW VARIABLE count,
                  Next == count' = count + 1,
                  TypeOK == count < 3
           PROVE  TypeOK /\ [Next]_count => TypeOK'
File "./Wrong.tla", line 1, character 1 to line 21, character 4:
[ERROR]: 1/6 obligations failed.
There were backend errors processing module `"Wrong"`.
 tlapm ending abnormally with Failure("backend errors: there are unproved obligations")
Raised at Stdlib.failwith in file "stdlib.ml", line 29, characters 17-33
Called from Tlapm_lib.process_module in file "src/tlapm_lib.ml", lines 492-493, characters 12-37
Called from Tlapm_lib.main.f in file "src/tlapm_lib.ml", line 640, characters 23-43
Called from Stdlib__List.fold_left in file "list.ml", line 125, characters 24-34
Called from Tlapm_lib.main in file "src/tlapm_lib.ml", line 643, characters 13-40
Called from Tlapm_lib.init in file "src/tlapm_lib.ml", line 659, characters 8-59

```

The exit code is 3. The failed obligation is step `<1>2` on line 18. From `count < 3`, one more increment doesn't give `count < 3`. The last lines are the text tlapm prints when it stops, and TLA-ts prints the same text.

## Prove a TypeScript file

`tla tlapm` also takes a TypeScript or JavaScript file. Save this as `deposit.ts`:

```ts
let balance = 0;

export const deposit = (amount: number) => {
  if (amount <= 0) return;
  balance += amount;
};

export const isSolvent = () => balance >= 0;
```

`npx tla deposit.ts` can't finish, because `balance` has no upper limit. A proof doesn't visit the states one by one, so it can:

```shell
npx tla tlapm deposit.ts
```

```text
(* created new ".tlacache/deposit.tlaps/deposit.thy" *)
(* fingerprints written in ".tlacache/deposit.tlaps/fingerprints" *)
File "deposit.tla", line 1, character 1 to line 38, character 4:
[INFO]: All 16 obligations proved.
```

You don't write the proof. TLA-ts translates the file to a TLA+ module and adds a proof by induction. The proof shows that every invariant holds at the start, and that every exported action keeps it true. `deposit.tla` is the name of that module. The run doesn't save it to disk.

A check tries `amount` from -3 to 3. This proof covers every integer.

### When the proof fails

Delete the `if (amount <= 0) return;` line, save the file as `broken.ts`, and prove it. The run exits with 3 and prints the obligation it couldn't prove:

```text
File "broken.tla", line 29, characters 5-6:
[ERROR]: Could not prove or check:
           ASSUME NEW VARIABLE balance,
                  vars == <<balance>>,
                  TypeOK == balance \in Int,
                  deposit(amount) == balance' = balance + amount,
                  isSolvent == balance >= 0,
                  Inv == /\ TypeOK
                         /\ isSolvent,
                  Inv ,
                  [Next]_vars ,
                  NEW CONSTANT amount \in Int,
                  <2>1
           PROVE  Inv'
File "broken.tla", line 1, character 1 to line 37, character 4:
[ERROR]: 1/16 obligations failed.
```

`PROVE  Inv'` asks for the invariants after a step. `deposit(amount)` adds any integer, so `balance` can go below zero.

A failed proof doesn't give you a trace. Run `npx tla broken.ts` to look for one. Here it finds `deposit(-3)`.

An invariant can also be true and still fail to prove. The proof starts from every state where the invariants hold, including states your code never reaches. This file fails for that reason:

```ts
let x = 0;
let y = 0;

export const step = () => {
  x += 1;
  y += x;
};

export const isPositive = () => y >= 0;
```

`isPositive` allows a state where `x` is -5, and a step from there can take `y` below zero. Export the fact that rules those states out, and the file proves:

```ts
export const isStarted = () => x >= 0;
```

### State laws and contracts

The `TLA` object states rules in TypeScript next to the code. A rule can call your functions, use npm packages and catch errors. Save this as `account.ts`:

```ts
import { TLA } from "tla";

let balance = 2;

export const withdraw = TLA.contract(
  (amount: 1 | 2 | 3) => {
    if (amount > balance) throw new Error("The balance is too low");
    balance -= amount;
    return balance;
  },
  ({ args: [amount], pre, exit }) =>
    TLA.modifies(() => [balance]) &&
    (exit.ok ? exit.value === pre(() => balance) - amount : TLA.unchanged(() => balance)),
);

TLA.invariant(() => balance >= 0);

TLA.forall((left: number, right: number) => Math.max(left, right) === Math.max(right, left));
```

Each call states one rule:

- `TLA.contract` says what one call of `withdraw` does. `pre` reads the state before the call, and `exit` holds the value it returns or the error it throws.
- `TLA.invariant` says what holds in every state.
- `TLA.forall` says what holds for every value of its parameters.

`npx tla account.ts` checks the rules on the states and values it can list. `npx tla tlapm account.ts` proves them for every integer:

```text
assumed: withdrawContract: every number is an integer
assumed: forallAt18: every number is an integer
checked: withdrawContract holds at the end of each of its 6 paths, which leaves the prover nothing to show
(* created new ".tlacache/account.tlaps/account.thy" *)
(* fingerprints written in ".tlacache/account.tlaps/fingerprints" *)
File "account.tla", line 1, character 1 to line 57, character 4:
[INFO]: All 24 obligations proved.
```

Read the `assumed:` lines, because the proof holds only where they do. Change `balance -= amount` to `balance -= 1` and both commands fail. The check exits with 12 and the proof exits with 3.

These functions belong inside a contract:

| Call                           | Description                                                           |
| ------------------------------ | --------------------------------------------------------------------- |
| `TLA.modifies(() => [a, b.c])` | The call changes nothing but these variables and properties           |
| `TLA.unchanged(() => a)`       | `a` is the same before and after the call                             |
| `TLA.eq(left, right)`          | The two values are equal, compared field by field                     |
| `TLA.assumes(callback, rule)`  | Each call of the callback follows the rule. Returns the calls it made |
| `TLA.assume(() => fact)`       | The proof takes the fact for granted and prints it                    |

The first three return whether they hold, so join them to the condition that the contract returns. TLA-ts refuses a contract that drops their answer.

A contract says nothing if its facts can never all be true, so both commands refuse it. `npx tla file.ts` exits with 75 when none of the calls that it makes meets them. `npx tla tlapm file.ts` exits with 255 when it can show that no input does:

```text
Error: No call that tla-ts makes meets what halfContract assumes, so a check of it says nothing
TlaTypeScriptError: half.ts:3:35 No input meets what halfContract assumes, so a proof of it would say nothing
```

The library's `check` function returns the status `"error"` for such a contract, with the first text in `failure.message`.

A contract of a method reads the instance from `this`, as in `({ this: cart, post }) => …`. For a loop that runs any number of times, pass `TLA.loopInvariant` the function and what holds at the start of each turn.

### What the proof covers

- An exported function that returns a boolean and changes no state is an invariant. A file without one proves only that each variable keeps its type.
- The file needs state. Without any, the run stops with `tla-ts finds no state to prove: declare the state with a top-level let`.
- `number` means the integers, and no result passes 2^53. TLA-ts prints this as an `assumed:` line. The proof doesn't cover fractions, and `/` stops the run unless you write `Math.floor(a / b)`.
- A proof takes a call and the work it leaves for later as one step, in plain functions as well as `async` ones. That work is the code after an `await`, promise callbacks, timers and `process.nextTick`. So the proof doesn't cover calls that overlap, or what other code sees before the work runs. The same holds for work that a file leaves when it loads.
- To check calls that overlap, make them wait on a `request` and [check the directory as a service](/docs/separate-models#check-a-directory-as-a-service). That check runs other calls while a call waits on a `request`. It doesn't run them before a timer or a promise callback. The check of a file, `npx tla file.ts`, runs other calls before a timer.
- The proof leaves out `TLA.constraint`, `TLA.view`, `TLA.symmetric` and `TLA.values`, which only limit the search of `npx tla file.ts`. It covers the states past them too.
- The proof leaves [temporal properties](/docs/temporal-properties) such as `TLA.eventually` to `npx tla file.ts`. It prints a `not proved:` line for each one.

TLA-ts first translates your code straight to TLA+. If that translation doesn't cover the code, TLA-ts proves the module that a check would run. That takes many more obligations, because the module also describes how JavaScript objects work. One file with 2 actions and two variables that name the same object took 18,005 obligations. The run took 1 min 12 s on 4 cores.

If neither way covers your code, the run stops with the position of the code it can't prove:

```text
TlaTypeScriptError: str.ts:2:30 tla-ts can't prove the method toUpperCase of s
```

From the [API](/docs/api), pass the result of `compile` to `prove`:

```ts
await prove(await compile({ source, fileName: "deposit.ts" }));
```

## Obligation statuses

The `prove` function of the [API](/docs/api) returns one status for each obligation.

| Status        | Meaning                                                                          |
| ------------- | -------------------------------------------------------------------------------- |
| `proved`      | A backend proved the obligation. The `prover` field names the backend            |
| `trivial`     | The obligation needs no backend                                                  |
| `failed`      | No backend proved the obligation. The `reason` field lists each backend's answer |
| `unsupported` | TLA-ts can't attempt the obligation. The `reason` field says why                 |

For `Counter.tla`, `prove` returns 3 `proved` and 3 `trivial` obligations. For `Wrong.tla`, the obligation on line 18 has this reason:

```text
smt timed out after 5 s, zenon exited with code 12: Zenon error: exhausted search space without finding a proof, isabelle exited with code 1: Failed to finish proof
```

## Backends

TLA-ts runs every prover that tlapm has a backend for. Cite the name in the second column to pick one for a step, such as `BY Z3 DEF Init`:

| Backend    | Name in a proof        | Program                 | Time limit | Comes with TLAPS |
| ---------- | ---------------------- | ----------------------- | ---------: | ---------------- |
| `smt`      | `SMT`                  | An SMT solver           |        5 s | Yes, as Z3       |
| `z3`       | `Z3`                   | `z3`                    |        5 s | Yes              |
| `cvc5`     | `CVC3`, `CVC4`         | `cvc5`                  |        5 s | No               |
| `verit`    | `veriT`                | `veriT`                 |        5 s | No               |
| `yices`    | `Yices`                | `yices-smt2`            |        5 s | No               |
| `zenon`    | `Zenon`                | `zenon`                 |       10 s | Yes              |
| `isabelle` | `Isa`, `Auto`, `Blast` | Isabelle/TLA+           |       30 s | Yes              |
| `ls4`      | `PTL`, `LS4`           | `ptl_to_trp` and `ls4`  |       10 s | Yes              |
| `spass`    | `Spass`                | `SPASS`                 |        5 s | No               |
| `tptp`     | None                   | `eprover`, the E prover |        5 s | No               |
| `zipper`   | `Zipper`               | `zipperposition`        |       30 s | No               |

An SMT solver decides formulas that mix logic with arithmetic, sets and functions. `smt` runs Z3. If Z3 isn't installed, it runs the first of cvc5, veriT and Yices that is.

### The order of the backends

A step that names no backend tries `smt`, then `zenon`, then `isabelle`, and stops at the first proof. This is tlapm's order. A step that cites `PTL` goes to `ls4`, because only LS4 decides temporal logic. In the run above, `smt` proved steps `<1>1` and `<1>2`, and `ls4` proved the `QED` step.

Change the order for the steps that name no backend with `--method`:

```shell
npx tla tlapm --method zenon,z3 Counter.tla
```

When a core is idle and a backend has run for more than half a second, `tla tlapm` starts the next backend in the list without waiting. The result still follows the order of the list. If `smt` and `isabelle` both prove a step, the result names `smt`. Pass `--threads 1` to run one backend after another.

The `prove` function takes the same list, with a time limit in milliseconds where you want one:

```ts
await prove({ source, backends: ["zenon", { name: "z3", timeLimitMs: 20_000 }] });
```

### Results that `prove` keeps

`prove` writes the result of each backend to `.tla-proofs` in the current folder, and the next call reuses it. TLA-ts runs a backend again after a change to any of these:

- The obligation, including the facts and definitions it uses
- The backend's program
- The version of TLA-ts

A failure is kept too. Its reason ends in `on an earlier run`, as in `smt timed out after 5 s on an earlier run`. A longer time limit runs the backend again. If the machine was busy during the first run, pass `cache: false` to run every backend again without reading or writing results:

```ts
await prove({ source, cache: false });
```

Pass a path as `cache` to keep the results somewhere else. Add `.tla-proofs` to your `.gitignore`. `tla tlapm` doesn't read this folder. It keeps its results in `.tlacache`, as tlapm does, and `--nofp` ignores them.

### Hand the module to tlapm

Pass `backends: "tlapm"` to `prove` to run the installed `tlapm` on the whole module. You get the same obligations and statuses, and tlapm picks and runs the provers:

```ts
await prove({ source, backends: "tlapm" });
```

### When a prover isn't installed

If a step needs a prover that isn't installed, `tla tlapm` names the program and says where to get it:

```text
Zenon is not installed. It comes with TLAPS: get TLAPS from https://github.com/tlaplus/tlapm/releases and put tlapm on the PATH.
```

The step still proves if another backend in its list proves it. `prove` gives the obligation the status `unsupported` if none of its backends is installed. It throws a `TlaMissingBackendError` before it starts if `backends` names a prover that isn't installed.

### Run your own command

`--solver <command>` or the `TLAPM_SMT_SOLVER` environment variable replaces the command of the `smt` backend. The shell runs the command with the path of the SMT-LIB file in `$file`:

```shell
npx tla tlapm --solver 'cvc5 --lang smt2 "$file"' Counter.tla
```

## Next step

The [CLI reference](/docs/cli) lists every `tla tlapm` option and exit code, including `--strict`, which also fails a module with missing proofs.
