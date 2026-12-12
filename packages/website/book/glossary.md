# Glossary

One-line meanings of the terms this book uses, in the sense TLA-ts uses them. The examples refer to a counter with one state variable, `count`.

## Terms

| Term            | Meaning                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| State           | One value for every state variable, such as `count = 2`. In TypeScript, the state variables are the top-level `let` declarations         |
| Action          | A way to move from one state to the next. In TypeScript, an exported function that changes state, such as `increment`                    |
| Step            | One move from a state to a next state. A call that returns without changing state isn't a step                                           |
| Invariant       | A condition that must be true in every state the check reaches, such as `count < 3`                                                      |
| Check           | One run of TLA-ts on a file. Also an exported function that returns something other than a boolean, which fails where it throws          |
| Trace           | The list of states from an initial state to the state where a property fails                                                             |
| State space     | Every state that the actions can reach from the initial states                                                                           |
| Distinct states | The number of different states a check found. Two paths to the same state count once                                                     |
| Deadlock        | A state from which no action can take a step                                                                                             |
| Safety          | A property that one finite trace can break. An invariant is a safety property                                                            |
| Liveness        | A property that says something happens at some point, such as `@eventually`. Only a run that goes on forever can break it                |
| Fairness        | A rule that leaves out runs where an action could run forever but never does. `@fair` and `@strongFair` set it                           |
| Constraint      | A condition that bounds the search. TLA-ts doesn't search past a state where it's false                                                  |
| Model           | The finite system that one check searches. It is a spec with a value for each constant, or a TypeScript file with bounded types          |
| Spec            | A description of a system as its initial states and its steps, written in TLA+                                                           |
| Module          | One TLA+ file. It starts with `---- MODULE Name ----` and ends with `====`                                                               |
| Config          | The configuration file `Spec.cfg`. It names the initial-state formula, the next-state formula, the constants and the properties to check |
| Obligation      | One formula that a prover backend must prove for a step of a TLA+ proof                                                                  |
| TLA+            | The specification language that TLA-ts transpiles TypeScript into                                                                        |
| TLC             | The model checker for TLA+ that runs on the Java virtual machine (JVM). `tla Spec.tla` reimplements it                                   |
| tlapm           | The TLA+ proof manager, which checks proofs written in TLA+. `tla tlapm` reimplements it                                                 |
| SANY            | The parser and semantic checker for TLA+. TLA-ts ports it, and its messages start with `Parsing file` and `Semantic processing`          |

## Where each term appears in output

The output of a failed check shows three of these terms:

```text
Error: Invariant Small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0
```

`Invariant Small` is the invariant. The numbered `State` blocks are the trace. The line `4 states generated, 4 distinct states found` reports the distinct states.

[Concepts](/book/concepts) explains these terms in order with one example.
