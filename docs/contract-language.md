# Proposal: a contract language for TypeScript

Status: proposal. No part of it is implemented. This document describes a language for contracts that TLA-ts can both check and prove, how each construct becomes TLA+, and the order to build it in.

The proposal adds one import, `tla/contract`. Its functions are ordinary TypeScript to the editor and the type checker, and TLA-ts reads them as logic. You state what a function needs, what it guarantees and what it leaves alone. You quantify over every integer or every account, and TLA-ts turns each statement into an obligation for Z3, Zenon, Isabelle or LS4.

## What you can state today

Today a rule is an exported function that returns a boolean and writes nothing. `src/typescript/proof.ts` calls it an invariant and puts it in `Inv`:

```ts
let balance = 0;
let log = 0;

export const withdraw = (amount: number) => {
  balance -= amount;
  log += 1;
};

export const isSolvent = () => balance >= 0;
```

`prove` fails this program at the step for `withdraw`, because `amount` ranges over every integer. The failure is correct. The problem is that you can't say what you meant, which is that a caller must pass an amount between 1 and the balance. You can only change the code to return early.

A boolean function describes one state of the whole program. These statements need more:

| Statement                                     | Why a boolean function can't state it                                      |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| "The caller passes a positive amount"         | It concerns a call, not a state                                            |
| "The balance drops by `amount`"               | It compares two states and reads a parameter                               |
| "No other account changes"                    | It needs a list of what the function may write                             |
| "`sum` is never negative while the loop runs" | It holds in the middle of a function, which no invariant sees              |
| "Every integer has a larger one"              | JavaScript can loop over a list, but not over every integer                |
| "The loop ends"                               | It needs a value that gets smaller, not a value that is true               |
| "Every waiting client is served"              | It concerns a whole run. `check` has tags for this, and `prove` lacks them |

Three results from the current code show the effect. I ran each program through `prove` at the commit before this proposal:

- `withdraw` above fails, and no annotation can fix it.
- A loop that adds up `invoices: number[]` stops with `TLAPS has no sum over a collection, so write the loop with a literal bound`. `proof-loops.ts` looks for a closed form of the loop, and this loop has none.
- A function tagged `@eventually` is proved as an invariant. `proof.ts` never reads the tags, so `prove` asks whether the job is done in every state, and fails on the first one.

## Which style to use

I compared four ways to write the same precondition and postcondition.

### JSDoc tags

```ts
/**
 * @requires amount > 0 && amount <= balance
 * @ensures balance === old(balance) - amount
 */
export const withdraw = (amount: number) => {
```

TLA-ts already reads tags such as `@fair` and `@leadsTo`. A tag works well when it is one word. It works badly for a formula: TypeScript doesn't type check a comment, a rename doesn't update it, and TLA-ts would need its own parser and its own error positions.

### TLA+ in a comment or a template string

```ts
tla`withdraw_ensures(amount) == balance' = balance - amount`;
```

This has all of TLA+, including what TypeScript can't express. It also asks you to know how TLA-ts names a variable and how it represents an array. The names break when you rename a variable. A person who reads only TypeScript can't review it.

### A separate contract object

```ts
contract(withdraw, { requires: (amount) => amount > 0, ensures: … });
```

This keeps the contract out of the function, which suits code you don't own. It repeats the parameters, and it has no place for a loop invariant.

### Clauses inside the function

```ts
export const withdraw = (amount: number) => {
  requires(() => amount > 0 && amount <= balance);
  ensures(() => balance === old(balance) - amount);
```

The parameters and the state are in scope. TypeScript checks the formula, and rename and "go to definition" work. A loop invariant goes in the loop. The program now imports a module, and that module must cost nothing when the program runs.

### Recommendation

Use clauses inside the function for formulas, and keep the JSDoc tags that name one word, such as `@fair`. For a specification that TypeScript can't express, keep `@refines ./Bank.tla`, which points at a TLA+ file. That gives each kind of statement one place:

| Statement                                     | Where it goes                                          |
| --------------------------------------------- | ------------------------------------------------------ |
| A rule about one state                        | An exported boolean function, as today                 |
| A rule about a call, a loop or a write        | A clause from `tla/contract`                           |
| Fairness of an action, bounds of the search   | A JSDoc tag, as today                                  |
| A temporal rule about one or two functions    | A JSDoc tag, as today                                  |
| A temporal rule with nesting or quantifiers   | `property` from `tla/contract`                         |
| An abstract specification of the whole system | A `.tla` file named by `@refines`, as today in `check` |

Existing files keep working. An exported boolean function stays an invariant.

## The language

### The rules for clauses

Every clause takes an arrow function. The functions in `tla/contract` have empty bodies, so a clause never evaluates its formula when your program runs. `old` and `forall` appear only inside clauses, so they never run either.

A formula is an expression in this subset of TypeScript:

- Literals, parameters, constants and state variables.
- Property reads, index reads, array and object literals.
- Arithmetic, comparison, `===`, `!`, `&&`, `||` and the conditional operator.
- `every`, `some`, `includes`, `has`, `length` and `size`.
- Calls of functions that write nothing.
- The functions of `tla/contract` in the next sections.

A formula that writes state, awaits, throws or calls an unknown function is a compile error that names the expression. TLA-ts never drops a clause that it can't translate.

The meaning of a formula is the TLA+ expression it translates to. `proof-translate.ts` already defines that translation for this subset, and `proof-domains.ts` defines the set for each type: `number` is `Int`, `T[]` is `Seq(T)`, and a union of literals is a finite set. The contract language adds operators to that translation and leaves the rest of it as it is.

### Preconditions and postconditions

```ts
import { ensures, old, requires } from "tla/contract";

export const withdraw = (amount: number) => {
  requires(() => amount > 0 && amount <= balance);
  ensures(() => balance === old(balance) - amount);
  balance -= amount;
  log += 1;
};
```

- `requires(() => P)` states what must be true when the function is called.
- `ensures(() => Q)` states what is true when it returns. Take a parameter to name the returned value: `ensures((result) => result >= 0)`.
- `old(e)` is the value of `e` when the function was called.

The parameters in `ensures` have the values the caller passed. A function that assigns to a parameter named in a clause is a compile error.

The clauses become definitions, and `old` becomes the absence of a prime:

```tla
withdraw_requires(amount) == amount > 0 /\ amount <= balance
withdraw(amount) ==
  /\ withdraw_requires(amount)
  /\ balance' = balance - amount
  /\ log' = log + 1
withdraw_ensures(amount) == balance' = balance - amount

THEOREM ASSUME Inv, NEW amount \in Int, withdraw(amount)
        PROVE  withdraw_ensures(amount)
```

The proof of `isSolvent` now succeeds, because the action includes its precondition.

An exported action is called by the outside world, so nothing in the file proves its precondition. TLA-ts reports each such precondition as an assumption, as described in [What a proof depends on](#what-a-proof-depends-on). For a call inside the file, the caller must prove it.

### Quantifiers

`forall` and `exists` have two forms:

```ts
forall((id: Account) => balances[id] >= 0);
forall(orders, (order) => order.total > 0);
exists((n: number) => n > limit);
```

The first form takes its domain from the type of the parameter. `number` means every integer. The second form takes the members of an array or a `Set`. They become `\A id \in Account : …` and `\A order \in Range(orders) : …`, and `exists` becomes `\E`.

`check` can't try every integer. It uses the finite set that `check` uses for that type today, which is -3 to 3 for `number`, and it prints that the result covers only that set. `prove` uses the unbounded set.

`===` on two objects compares identity in JavaScript, and `prove` rejects it today. The module adds `equals(a, b)`, which compares contents and becomes `=` in TLA+.

There is no `implies` function. Write `order === null || order.isPaid`. TypeScript narrows `order` across `||`, and it can't do that across the arguments of a function.

### Frame conditions

A postcondition says what changed. The reader also has to know what didn't:

```ts
export const transfer = (from: Account, to: Account, amount: number) => {
  requires(() => from !== to && amount > 0 && balances[from] >= amount);
  ensures(() => balances[from] === old(balances[from]) - amount);
  ensures(() => balances[to] === old(balances[to]) + amount);
  modifies(() => [balances[from], balances[to]]);
  balances[from] -= amount;
  balances[to] += amount;
};
```

`modifies` lists every place the function may write. TLA-ts proves that everything else keeps its value:

```tla
transfer_modifies(from, to, amount) ==
  /\ fees' = fees
  /\ \A id \in Account \ {from, to} : balances'[id] = balances[id]
```

The frame condition carries the proof that a caller needs. I wrote this module by hand and proved it with `tla tlapm`. From the two postconditions and the frame condition, `Inv'` proves. When I removed the frame condition, `Inv'` failed, because the postconditions say nothing about the third account.

A function without `modifies` gets the list that `proof.ts` computes today from the assignments it finds. `modifies(() => [])` states that a function writes nothing. `unchanged(place)` is a formula for one place, and means `equals(place, old(place))`.

### Calls use the contract

A function with a contract is proved once. At each call, TLA-ts uses the contract and doesn't look at the body:

1. The caller proves the precondition.
2. The places in `modifies` get new, unknown values.
3. The caller may assume the postcondition about those values.

Today `proof-translate.ts` copies the body of a function into each caller, and it rejects a function that calls itself. With a contract, a recursive function has a meaning at the call, and the size of a proof doesn't grow with the depth of the calls.

### Loops

A loop needs a statement that is true before and after every iteration, and a value that proves the loop ends:

```ts
export const settle = (invoices: number[]) => {
  let sum = 0;
  for (let index = 0; index < invoices.length; index++) {
    invariant(() => index <= invoices.length && sum >= 0);
    decreases(() => invoices.length - index);
    if (invoices[index] > 0) sum += invoices[index];
  }
  paid = sum;
};
```

TLA-ts adds the types of the variables that the loop changes, so you don't write `sum` is an integer. The loop becomes three obligations:

- The invariant holds before the first iteration.
- If the invariant and the loop's condition hold, one iteration restores the invariant, and `decreases` gets smaller and stays at or above 0.
- After the loop, the code may use the invariant and the negated condition, and nothing else about the loop.

```tla
settle(invoices) ==
  \E index, sum : /\ settle_loop(invoices, index, sum)
                  /\ ~(index < Len(invoices))
                  /\ paid' = sum
```

`prove` rejects this loop today. I wrote the three obligations by hand, and `tla tlapm` proves all of them. When I removed `sum >= 0` from the invariant, the last one failed.

This form of the action allows more results than the code has. A proof about it holds for the code. A failed proof may mean that the invariant is too weak, so the message must say "couldn't prove" and not "violated". A loop without an `invariant` keeps today's treatment, a closed form or an unrolled loop.

### Hints for a prover

`assert(() => P)` inside a function is a step on the way. TLA-ts proves `P` at that point and then uses it for the rest of the function. It becomes a numbered step in the TLA+ proof, so each prover sees two smaller obligations.

### Ghost state and spec functions

Some rules need a value that the program doesn't keep, such as everything that was ever deposited:

```ts
const deposited = ghost(0);

export const deposit = (amount: number) => {
  requires(() => amount > 0);
  ghostly(() => {
    deposited.value += amount;
  });
  balance += amount;
};

export const isBacked = () => balance <= deposited.value;
```

A ghost variable becomes a TLA+ variable. Only `ghostly` blocks may write it, and only clauses, invariants and `ghostly` blocks may read it. TLA-ts reports any other read as an error. That rule makes the program behave the same without its ghost code. `ghostly` never calls its function when your program runs.

A spec function defines a value for formulas:

```ts
const total = spec((amounts: readonly number[]): number => {
  decreases(() => amounts.length);
  return amounts.length === 0 ? 0 : amounts[0] + total(amounts.slice(1));
});
```

It writes nothing, and `decreases` proves that its recursion ends. It becomes a recursive TLA+ function. tlapm rejects the `RECURSIVE` keyword, so the translation must define the function on a set and generate the proof that the definition holds. This is the part of the proposal I'm least sure of, and I haven't proved an example.

### Temporal properties

The tags cover a rule about one or two functions. `property` covers the rest:

```ts
export const isServed = property(() =>
  forall((client: Client) => leadsTo(isWaiting(client), granted === client)),
);
```

Each form is one TLA+ operator:

| Tag today           | In `property`                     | TLA+         |
| ------------------- | --------------------------------- | ------------ |
| An exported boolean | `always(P)`                       | `[]P`        |
| `@always`           | `always(P)`, where `P` has `old`  | `[][P]_vars` |
| `@eventually`       | `eventually(P)`                   | `<>P`        |
| `@alwaysEventually` | `always(eventually(P))`           | `[]<>P`      |
| `@eventuallyAlways` | `eventually(always(P))`           | `<>[]P`      |
| `@leadsTo other`    | `leadsTo(P, Q)`                   | `P ~> Q`     |
| `@fair`             | None. Fairness belongs to actions | `WF_vars(A)` |
| `@strongFair`       | None                              | `SF_vars(A)` |

`check` gives these to the liveness checker, as it does for the tags. `prove` needs an argument for why progress happens. For `leadsTo`, that is the fair action that makes the step:

```ts
/** @fair */
export const finish = () => {
  if (status === "running") status = "done";
};

export const isFinished = property(() =>
  leadsTo(status === "running", status === "done", { by: finish }),
);
```

TLA-ts generates the three premises of TLA+'s WF1 rule, and LS4 joins them:

```tla
<1>1. TypeOK /\ status = "running" /\ [Next]_vars => status' = "running" \/ status' = "done"
<1>2. TypeOK /\ status = "running" /\ <<finish>>_vars => status' = "done"
<1>3. TypeOK /\ status = "running" => ENABLED <<finish>>_vars
<1>. QED BY <1>1, <1>2, <1>3, Invariance, PTL DEF Spec
```

I wrote this proof by hand. `tla tlapm` and TLAPS 1.6.0-pre both prove its 16 obligations, with SMT for the first two steps and LS4 for the last. A rule that needs many steps of progress takes a `decreases` option, which becomes a proof by induction over that value.

### How this connects to TLA+

Every construct is a TLA+ expression, so the generated module is one you can read, and TLAPS can prove it without TLA-ts. Two paths connect a program to a specification that you write in TLA+:

- `@refines ./Bank.tla` works in `check` today. For `prove`, it becomes two obligations: each initial state maps to an initial state of `Bank`, and each step maps to a step of `Bank` or to no change.
- `prove(options)` takes a `.tla` module. A project can keep its hard theorems there, and use TypeScript for the rest.

## What a proof depends on

A proof is worth as much as the statements it takes for granted. The language keeps that list short and always reports it:

- **Exported preconditions**: the outside world must meet them.
- **Trusted contracts**: `trusted()` in a function marks a contract whose body TLA-ts doesn't prove, such as a wrapper around `fetch`.
- **Types**: an exported action receives values of its declared types.

`ProveResult` gets a field named `assumptions` that lists each one with its position in the source.

A precondition that nothing can meet makes every postcondition true. For each `requires`, TLA-ts asks the first backend to prove `FALSE` from `Inv` and the precondition. If it succeeds, the run fails with "no call can meet this precondition". A solver that doesn't answer isn't proof that the precondition is possible, so `check` also reports an action that no explored state enables.

Reading `xs[10]` from a shorter array gives an unspecified value in TLA+ and `undefined` in JavaScript. A formula that reads an index gets one more obligation, that the index is in range at that point.

## What each clause does in `check` and `prove`

| Clause      | In `check`                                                                    | In `prove`                                                           |
| ----------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `requires`  | An exported action skips the call. An internal call that fails is a violation | A fact in the function. An obligation at each internal call          |
| `ensures`   | A violation if false when the function returns                                | An obligation in the function. A fact after each call                |
| `modifies`  | A violation if another place changed                                          | An obligation in the function. The other places keep values at calls |
| `invariant` | A violation at the iteration that breaks it                                   | Two obligations, and a fact after the loop                           |
| `decreases` | A violation if it doesn't get smaller, or is below 0                          | Part of the obligation for one iteration                             |
| `assert`    | A violation if false                                                          | An obligation, then a fact                                           |
| `property`  | A temporal property for the liveness checker                                  | An invariance or a WF1 proof                                         |

`check` finds the counterexample, and `prove` covers the values that `check` can't try. Running `check` first is the faster way to find a wrong contract, because it prints a trace.

A failed obligation names the clause and its position in the TypeScript file. The message could read:

```text
bank.ts:9:3 couldn't prove ensures: balances[to] === old(balances[to]) + amount
  smt timed out after 5 s, zenon exited with code 12, isabelle exited with code 1
```

## Where the code goes

- `src/contract.ts` holds the functions that `tla/contract` exports. They have types and empty bodies.
- `src/typescript/contracts.ts` reads the clauses from the TypeScript syntax tree and returns a list of values with a `kind`. It rejects a clause in the wrong place. `check` and `prove` both use it, so a clause has one meaning.
- `src/typescript/spec/frame.ts` and `model.ts` turn the list into invariants, action properties and assertions for `check`.
- `src/typescript/proof.ts` turns the list into definitions and proof steps. `proof-translate.ts` gets the new operators, and `proof-loops.ts` gets the loop rule.
- `src/obligations` and `src/prover` don't change. A contract is ordinary TLA+ when it reaches them, so every backend works from the first phase.

`prove` has a second translator since [#2402](https://github.com/aidenybai/tla-ts/pull/2402). It runs `proof.ts` first, and proves the module that `compile` gives to `check` if `proof.ts` can't translate the program. The list of clauses doesn't depend on either translator, so both can read it.

## The order to build it

Each phase works without the next one. Each one ends with programs that must prove, and the same programs with a bug that must fail.

1. **Tags in `prove`.** Read the tags that `prove` ignores today. Prove `@always` as a step property, and report `@eventually`, `@leadsTo` and the others as unsupported. This fixes the wrong reading of `@eventually` before any new syntax exists.
2. **Preconditions and postconditions.** Add `requires`, `ensures`, `old`, `forall`, `exists` and `equals` on exported actions, in `check` and `prove`, with the `assumptions` field and the test for a precondition that nothing meets. `withdraw` must prove.
3. **Frames and calls.** Add `modifies`, `unchanged` and `trusted`, and use contracts at calls. `transfer` must prove, and must fail if it also writes `fees`.
4. **Loops.** Add `invariant`, `decreases` and `assert`. `settle` must prove, and must fail without `sum >= 0`.
5. **Ghost state and spec functions.** Add `ghost`, `ghostly` and `spec`. A ledger must prove that the balances add up to a constant.
6. **Liveness and refinement.** Add `property`, prove `leadsTo` with a fair action, and prove `@refines`.

Phases 2 to 4 cover the gap in the review. Phases 5 and 6 each depend on an open problem: recursive functions in tlapm, and the choice of the action that makes progress.

## Decisions for the reviewer

- **The skipped call.** `check` skips a call of an exported action whose precondition is false. The alternative is to report a violation, which would make every precondition fail, because `check` tries every value of the type. The risk is a precondition that hides a bug, and the reported assumptions are the answer to it.
- **The import.** `tla/contract` makes `tla` a runtime dependency of the code that uses it. A build step that removes the clauses would avoid that. I'd measure the cost of the empty calls first.

## What this leaves out

- **Async functions.** A clause on an async function needs a rule for what other actions may do at each `await`. This proposal accepts clauses only on functions that run without a break.
- **Exceptions.** `prove` rejects a function that throws. A clause for the state after an exception can come later.
- **Fractions.** `number` stays `Int` in `prove`, which rejects a fraction today.
- **Triggers.** SMT solvers let you name the terms that activate a quantifier. The tlapm encoding has none, and `assert` covers part of the need.

The core idea is that a contract is TLA+ written in TypeScript. TypeScript checks its names and types, TLA+ gives it a meaning, and an installed solver proves it. A boolean function stays the way to state a rule about one state, and it stops being the only way to state a rule.
