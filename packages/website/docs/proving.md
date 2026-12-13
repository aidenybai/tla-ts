# Proving a TLA+ module

Run `npx tla tlapm Module.tla` to check the proofs in a TLA+ module. This page proves one theorem, breaks it, and lists the statuses and backends.

## What a proof check does

A model check visits the states of one finite model. A proof covers every value of the constants and every state. TLA-ts ports tlapm, the TLA+ proof manager, to TypeScript.

`tla tlapm` splits each proof into obligations. An obligation is one formula that a backend has to show from the facts the proof step cites. A backend is a prover that decides an obligation.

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

Run the prover. `--threads 1` keeps it on one worker thread. Without the option, `tla tlapm` uses every core.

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
smt answered unknown, zenon answered unknown, isabelle answered unknown
```

## Backends

TLA-ts has five backends, all written in TypeScript and all run inside the `tla` process:

- `smt` and `z3`, a port of the Z3 solver
- `zenon`, a port of Zenon
- `isabelle`, a port of Isabelle
- `ls4`, which decides the temporal steps you mark with `PTL`

A step with a plain `BY` tries three backends in order: `smt` for 5 s, `zenon` for 10 s and `isabelle` for 30 s. In the run above, `smt` proved steps `<1>1` and `<1>2`, and `ls4` proved the `QED` step.

TLA-ts never looks for a solver on your `PATH`. A step that names a prover without a port gets the status `unsupported`. Changing step `<1>1` to `BY Yices DEF Init, TypeOK` gives this reason:

```text
tla-ts has no yices backend
```

TLA-ts runs another SMT solver only when you name its command yourself, with `--solver <command>` or the `TLAPM_SMT_SOLVER` environment variable.

## Next step

The [CLI reference](/docs/cli) lists every `tla tlapm` option and exit code, including `--strict`, which also fails a module with missing proofs.
