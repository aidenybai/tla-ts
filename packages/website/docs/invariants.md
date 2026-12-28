# Invariants and checks

TLA-ts evaluates two kinds of exported function in every state. An invariant must return `true`, and a check must not throw.

## An invariant must return true in every state

An invariant is an exported function that takes no parameters and returns a boolean. TLA-ts calls it in every state it reaches. The run fails in the first state where the function returns `false`.

This is the bank transfer from [State and actions](/docs/state-and-actions), with its guard removed:

```ts
let balances = { alice: 2, bob: 2 };

export const transfer = (from: "alice" | "bob", to: "alice" | "bob", amount: 1 | 2) => {
  balances[from] -= amount;
  balances[to] += amount;
};

export const noOverdraft = () => balances.alice >= 0 && balances.bob >= 0;
```

`noOverdraft` is the invariant. It reads state and changes nothing. A function that returns a boolean and assigns to a state variable, even one it sets back before it returns, could be an action or an invariant. TLA-ts stops at it and says so.

```shell
npx tla bank.ts
```

The run fails. The output from the first `Error:` line is:

```text
Error: Invariant noOverdraft is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
balances = [alice |-> 2, bob |-> 2]

State 2: <transfer("bob","alice",1) line 854, col 31 to line 854, col 90 of module ProgramCode>
balances = [alice |-> 3, bob |-> 1]

State 3: <transfer("bob","alice",2) line 854, col 31 to line 854, col 90 of module ProgramCode>
balances = [alice |-> 5, bob |-> -1]

15 states generated, 6 distinct states found, 3 states left on queue.
The depth of the complete state graph search is 3.
Finished in 00s at (2026-12-24 04:38:36)
```

The first line names the invariant. State 3 is the state where it returned `false`. The command exits with status 12.

## The passing run

Put the guard back as the first line of `transfer`:

```ts
if (balances[from] < amount) return;
```

Run the file again:

```text
Model checking completed. No error has been found.
  Estimates of the probability that TLC did not check all reachable states
  because two distinct states had the same fingerprint:
  calculated (optimistic):  val = 6.5E-18
29 states generated, 5 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 2.
The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 4 and the 95th percentile is 4).
Finished in 00s at (2026-12-24 04:38:35)
```

`noOverdraft` returned `true` in all 5 states. The command exits with status 0.

## A check must not throw

A check is an exported function that returns any value other than a boolean. TLA-ts calls it in every state. The run fails in a state where the call throws.

An async function returns a promise, so it is a check. If one with no parameters resolves to `false`, the run stops, because TLA-ts can't tell whether you meant it as an invariant.

The run stops the same way when a function with no parameters returns `false` and its return type may be a boolean but needn't be, such as `boolean | undefined`, `any` or `unknown`. Give it the return type `boolean` to make it an invariant. A React component that TLA-ts renders can return `false` without stopping the run.

A function that returns a boolean but takes parameters is a check too, so a call that returns `false` doesn't fail the run. In a model with state, TLA-ts prints a note that says so.

This model keeps a list of accounts. `aliceBalance` returns a number, so it is a check:

```ts
let accounts: { owner: "alice" | "bob"; balance: number }[] = [
  { owner: "alice", balance: 2 },
  { owner: "bob", balance: 2 },
];

export const close = (owner: "alice" | "bob") => {
  if (accounts.length === 1) return;
  accounts = accounts.filter((account) => account.owner !== owner);
};

export const aliceBalance = () => accounts.find((account) => account.owner === "alice").balance;
```

The run fails after one call:

```text
Error: The first argument of Assert evaluated to FALSE; the second argument was:
"TypeError: Cannot read properties of undefined (reading 'balance')"
Error: The behavior up to this point is:
State 1: <Initial predicate>
accounts = <<[owner |-> "alice", balance |-> 2], [owner |-> "bob", balance |-> 2]>>

State 2: <close("alice") line 878, col 17 to line 878, col 65 of module ProgramCode>
accounts = <<[owner |-> "bob", balance |-> 2]>>
```

The second line is the error Node would print. The trace says how to reach it. Close alice's account, then read her balance. After the trace, the output lists positions in the generated TLA+ module. You can skip them.

Change the last line to `accounts.find((account) => account.owner === "alice")?.balance ?? 0` and the run passes with 3 distinct states.

## Errors you throw yourself

By default, a check fails on a `TypeError`, a `RangeError` or a `ReferenceError` that the JavaScript engine raises. An error your own code throws doesn't fail the run. An action that changes the state and then throws its own error still makes a step, and the changes stay, as they do in Node.

This version of `aliceBalance` throws its own error. It passes by default:

```ts
export const aliceBalance = () => {
  const account = accounts.find((innerAccount) => innerAccount.owner === "alice");
  if (account === undefined) throw new Error("alice has no account");
  return account.balance;
};
```

TLA-ts prints one line for each function that throws an error of its own:

```text
"aliceBalance throws (not a violation): alice has no account"
```

Pass `-strictThrows` to fail on every thrown value:

```shell
npx tla -strictThrows accounts.ts
```

```text
Error: The first argument of Assert evaluated to FALSE; the second argument was:
"alice has no account"
Error: The behavior up to this point is:
State 1: <Initial predicate>
accounts = <<[owner |-> "alice", balance |-> 2], [owner |-> "bob", balance |-> 2]>>

State 2: <close("alice") line 906, col 17 to line 906, col 65 of module ProgramCode>
accounts = <<[owner |-> "bob", balance |-> 2]>>
```

To hold one function to that rule, tag it with `@throws {never}`. Any value it throws then fails the run, and the other functions keep the default:

```ts
/** @throws {never} */
export const aliceBalance = () => {
```

## Write the invariant first

A passing run only says that the invariants and checks you exported held. It says nothing about a rule you didn't write down. State the rule your code must keep as a function before you trust a pass.

An invariant looks at one state at a time. To state a rule about a step or about the future, read [Temporal properties](/docs/temporal-properties).
