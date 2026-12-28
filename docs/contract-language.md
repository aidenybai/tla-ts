# The contract language

You write a contract in a `.tla.ts` file next to the TypeScript module it describes. The module doesn't import anything from tla-ts and doesn't change. The contract file imports one name, `TLA`, and tla-ts translates its formulas to TLA+. It never runs them.

The same language also writes a whole TLA+ specification that has no TypeScript module. The [last section](#write-a-specification-without-a-module) covers that.

## Write a contract

This module keeps account balances:

```ts
// ledger.ts
export type Account = "alice" | "bob" | "carol";

export const balances: Record<Account, number> = { alice: 0, bob: 0, carol: 0 };

export let transfers = 0;

export const deposit = (id: Account, amount: number) => {
  if (amount <= 0) throw new RangeError("A deposit must be positive");
  balances[id] += amount;
};
```

The contract file states what the module starts as, what each function does, and what is always true:

```ts
// ledger.tla.ts
import * as ledger from "./ledger";
import { TLA } from "tla";

type State = typeof ledger;

export const Init = (state: State) =>
  TLA.forall(TLA.domain(state.balances), (id) => state.balances[id] === 0) && state.transfers === 0;

export const Deposit = TLA.contract(ledger.deposit, ([id, amount], pre: State, post: State, exit) =>
  amount > 0
    ? exit.ok &&
      TLA.eq(post, { ...pre, balances: { ...pre.balances, [id]: pre.balances[id] + amount } })
    : !exit.ok && exit.error instanceof RangeError && TLA.eq(post, pre),
);

export const Solvent = (state: State) =>
  TLA.forall(TLA.domain(state.balances), (id) => state.balances[id] >= 0);
```

Run `tla ledger.tla.ts` to prove it. tla-ts proves that the code of each function meets its contract, and that the contracts keep each invariant. It also runs the module and evaluates the contracts on every step that it reaches.

## What a contract file contains

| Definition                               | Meaning                                                                     |
| ---------------------------------------- | --------------------------------------------------------------------------- |
| `type State` or `interface State`        | The state. Use `typeof module` for the module's exported variables          |
| `Init`                                   | What the state starts as. tla-ts proves it from the initial values          |
| `TLA.contract(fn, formula)`              | What one call of an exported function does                                  |
| An exported formula                      | An invariant, or a property if it has a temporal operator. tla-ts proves it |
| A formula or a value that isn't exported | A helper for the other formulas                                             |
| `Fairness`                               | `TLA.WF` and `TLA.SF` of contracts, which liveness properties assume        |
| `TLA.loopInvariant(fn, formula)`         | A fact about a loop that tla-ts can't infer                                 |

An invariant takes a state, or reads the module directly. `(state: State) => state.count >= 0` and `() => counter.count >= 0` are the same invariant.

## How a contract reads one call

The formula takes `(args, pre, post, exit)`. TypeScript infers `args` and `exit` from the signature of the function.

- **`args`**: the tuple of arguments. Destructure it to name them.
- **`pre`**: the state before the call. `pre.count` is `count` in TLA+.
- **`post`**: the state after the call. `post.count` is `count'`.
- **`exit`**: `{ ok: true, value }` when the function returns, and `{ ok: false, error }` when it throws.

### What didn't change

A contract must say what every variable does. `TLA.eq(post, { ...pre, count: 1 })` sets `count` and becomes `count' = 1 /\ UNCHANGED other`. If a contract leaves a variable open, a caller can't assume anything about it, and an invariant that needs it fails.

### Preconditions

A precondition is a disjunct at the top of the formula that reads neither `post` nor `exit`:

```ts
export const Largest = TLA.contract(
  subject.largest,
  ([values], _pre, _post, exit) =>
    !(values.length > 0) ||
    (exit.ok &&
      values.every((value) => value <= exit.value) &&
      values.some((value) => value === exit.value)),
);
```

This is the implication `Len(values) > 0 => …`. A function in the module that calls `largest` must prove `values.length > 0`. Nothing in the module proves it for calls from outside, so tla-ts prints `assumed: Every caller of largest establishes values.length > 0`.

### Exceptions

If the function can throw where the contract doesn't mention `exit`, the proof fails with `deposit can throw where its contract doesn't mention exit`. `exit.error instanceof RangeError` compares the class of the error, and is also true for a class that extends `RangeError`.

### Callbacks

In `args`, a callback is the sequence of the calls that the function made to it. Each call is `{ args, exit }`:

```ts
export const WithLock = TLA.contract(
  lock.withLock,
  ([task, attempt], pre: State, post: State, exit) =>
    pre.isHeld
      ? !exit.ok && exit.error instanceof lock.LockHeldError && post.isHeld
      : !post.isHeld && TLA.eq(task, [{ args: [attempt], exit }]),
);
```

The last line says that `withLock` calls `task` once, with `attempt`, and exits the way `task` did. tla-ts proves this for every value that `task` returns and every error that it throws. A function may call its callback at most once.

### Calls between functions

When `transfer` calls `withdraw`, tla-ts uses the contract of `withdraw` and doesn't read its body. If the contract of `withdraw` doesn't hold, tla-ts reports `transfer` as `blocked: it relies on withdraw`. A function without a contract has its body followed at the call.

### Ghost state

A ghost is a field of `State` that the module doesn't export:

```ts
type State = typeof ledger & { readonly held: number };
```

`Init` gives it a value, and each contract says what it becomes. No code sets a ghost, so a contract that doesn't mention it leaves it open.

### Loops

tla-ts guesses what a loop keeps true from the loop's condition and the contract. It then proves each guess, and drops the ones it can't prove. The loop in `largest` needs nothing from you. It proves that a loop ends by the distance between the two sides of its condition, so the condition must compare a counter with `<`, `<=`, `>` or `>=`.

A sum needs a formula that is in neither place. State it with `TLA.loopInvariant`:

```ts
TLA.loopInvariant(
  subject.triangle,
  (_args, _pre, _post, locals: { total: number; index: number }) =>
    2 * locals.total === locals.index * (locals.index - 1),
);
```

`locals` names the variables of the function. The formula must hold each time the loop tests its condition. If a function has several loops, write one call for each, in order. When a proof fails, tla-ts prints the facts that it knows about the loop.

## State liveness

`Fairness` says which functions keep being called. `TLA.WF(Start)` means that something calls `start` again and again while it can change the state:

```ts
export const Fairness = () => TLA.WF(Start) && TLA.WF(Finish);

export const Finishes = () => TLA.leadsTo(job.status === "running", job.status === "done");
export const Completes = () => TLA.eventually((state: State) => state.status === "done");
```

Fairness is about callers, not about your code, so tla-ts prints it as an assumption.

## How TypeScript becomes TLA+

A formula has the meaning of the TLA+ it becomes. Where JavaScript gives an expression another meaning, tla-ts rejects it and names the form to write.

| TypeScript                           | TLA+                                             |
| ------------------------------------ | ------------------------------------------------ |
| `true`, `false`, `"a"`, `12`, `0xff` | `TRUE`, `FALSE`, `"a"`, `12`, `255`              |
| `a && b`, `a \|\| b`, `!a`           | `a /\ b`, `a \/ b`, `~a`                         |
| `!a \|\| b`                          | `a => b`                                         |
| `a === b`, `a !== b` for primitives  | `a = b`, `~(a = b)`                              |
| `c ? a : b`                          | `IF c THEN a ELSE b`                             |
| `a + b`, `a - b`, `a * b`, `a ** b`  | `a + b`, `a - b`, `a * b`, `a ^ b`               |
| `a < b`, `a <= b`, `a > b`, `a >= b` | The same operators, for numbers                  |
| `const x = e; return f;`             | `LET x == e IN f`                                |
| `[a, b]`                             | `<<a, b>>`                                       |
| `xs[i]`                              | `xs[i + 1]`                                      |
| `xs.length`                          | `Len(xs)`                                        |
| `[...xs, a]`, `[...xs, ...ys]`       | `Append(xs, a)`, `xs \o ys`                      |
| `xs.slice(1)`                        | `SubSeq(xs, 2, Len(xs))`                         |
| `xs.map(f)`                          | `[i \in 1..Len(xs) \|-> f(xs[i])]`               |
| `xs.filter(f)`                       | `SelectSeq(xs, f)`                               |
| `xs.every(f)`, `xs.some(f)`          | `\A i \in 1..Len(xs) : …`, `\E i \in …`          |
| `xs.includes(a)` for primitives      | `\E i \in 1..Len(xs) : xs[i] = a`                |
| `{ x: a, y: b }`                     | `[x \|-> a, y \|-> b]`                           |
| `r.x`, `f[k]`                        | `r.x`, `f[k]`                                    |
| `{ ...f, [k]: e }`                   | `[f EXCEPT ![k] = e]`                            |
| `post.x`                             | `x'`                                             |
| `TLA.eq(post.x, pre.x)`              | `UNCHANGED x`                                    |
| `(x) => e` as an argument            | `LAMBDA x : e`                                   |
| `const F = (x) => e`                 | `F(x) == e`, with `RECURSIVE` if it calls itself |

These differences decide most of the rejections:

- **Equality**: JavaScript compares objects by reference and TLA+ compares them by value. `===` works on numbers, strings and booleans. Write `TLA.eq(a, b)` for everything else.
- **Division**: JavaScript's `/` gives a fraction, and `%` can be negative. Write `TLA.div`, `TLA.mod` or `TLA.divide`.
- **Truth**: TLA+ has no truthy values. `!count` is an error, and so is `count && other`.
- **Indexes**: an array starts at 0 in both files, and tla-ts adds 1 in TLA+. Negative indexes, `slice(-1)` and `slice(a, b)` are errors. Write `TLA.SubSeq(xs, first, last)`, which counts from 1.
- **Keys**: `{ ...f, [k]: e }` adds a key in JavaScript, and `EXCEPT` doesn't. tla-ts accepts it when the type shows that `f` has the key.
- **Missing values**: `xs[9]` of a shorter array is `undefined` in JavaScript and an unspecified value in TLA+. In a contract, tla-ts proves that the index is in range. TLC stops with an error.
- **Calls**: a formula can call other formulas and `TLA.*`. `Date.now()`, `new`, `await`, `xs.push(1)` and assignments are errors.

## The operators of `TLA`

Each one is the TLA+ operator in the second column. `TLA.contract` and `TLA.loopInvariant` attach a formula to code instead.

| `TLA.*`                                                 | TLA+                                       |
| ------------------------------------------------------- | ------------------------------------------ |
| `forall(S, (x) => P)`, `exists(S, (x) => P)`            | `\A x \in S : P`, `\E x \in S : P`         |
| `forall((x) => P)`, `exists((x) => P)`                  | `\A x : P`, `\E x : P`                     |
| `choose(S, (x) => P)`, `choose((x) => P)`               | `CHOOSE x \in S : P`, `CHOOSE x : P`       |
| `eq(a, b)`                                              | `a = b`                                    |
| `Nat`, `Int`, `Real`, `BOOLEAN`, `STRING`               | The same sets                              |
| `Set(a, b)`, `range(a, b)`                              | `{a, b}`, `a..b`                           |
| `Record({ x: S })`, `Tuple(S, T)`                       | `[x : S]`, `S \X T`                        |
| `Seq(S)`, `Fn(S, T)`                                    | `Seq(S)`, `[S -> T]`                       |
| `SUBSET(S)`, `UNION(S)`                                 | `SUBSET S`, `UNION S`                      |
| `isIn(x, S)`, `isSubset(S, T)`                          | `x \in S`, `S \subseteq T`                 |
| `union(S, T)`, `intersection(S, T)`, `difference(S, T)` | `S \cup T`, `S \cap T`, `S \ T`            |
| `filter(S, (x) => P)`, `map(S, (x) => e)`               | `{x \in S : P}`, `{e : x \in S}`           |
| `Cardinality(S)`, `IsFiniteSet(S)`                      | The same operators                         |
| `mapsTo(S, (x) => e)`, `apply(f, x)`                    | `[x \in S \|-> e]`, `f[x]`                 |
| `domain(f)`                                             | `DOMAIN f`, which starts at 0 for an array |
| `except(f, x, e)`                                       | `[f EXCEPT ![x] = e]`                      |
| `SubSeq(xs, m, n)`                                      | `SubSeq(xs, m, n)`                         |
| `div(a, b)`, `mod(a, b)`, `divide(a, b)`                | `a \div b`, `a % b`, `a / b`               |
| `enabled((post) => A)`                                  | `ENABLED A`                                |
| `always(P)`, `always(A, v)`                             | `[]P`, `[][A]_v`                           |
| `eventually(P)`, `eventually(A, v)`                     | `<>P`, `<><<A>>_v`                         |
| `leadsTo(P, Q)`                                         | `P ~> Q`                                   |
| `WF(A, v)`, `SF(A, v)`                                  | `WF_v(A)`, `SF_v(A)`                       |
| `whilePlus(F, G)`                                       | `F -+-> G`                                 |
| `cdot(A, B)`                                            | `A \cdot B`                                |
| `EE((hidden: { x: T }) => F)`, `AA(…)`                  | `\EE x : F`, `\AA x : F`                   |
| `INSTANCE(Module, { N: e })`                            | `INSTANCE Module WITH N <- e`              |
| `assume(F)`, `theorem(F)`, `label("P", F)`              | `ASSUME F`, `THEOREM F`, `P:: F`           |

A set carries the TypeScript type of its elements, so `(n) => …` in `TLA.forall(TLA.Nat, (n) => …)` takes a number. `v` is the whole state unless you pass a function of the state.

A contract can't use temporal operators, `enabled`, `EE`, `AA`, `INSTANCE`, `Real` or `divide`, because it describes one call. Use them in properties and specifications.

## Write a specification without a module

A `.tla.ts` file without `TLA.contract` is a TLA+ module. An action takes `(pre, post)`, a constant is a `declare const`, and `import` stands for `EXTENDS` or `INSTANCE`:

```ts
// DieHard.tla.ts
export interface State {
  readonly big: number;
  readonly small: number;
}

export const FillSmallJug = (pre: State, post: State) => post.small === 3 && post.big === pre.big;
```

Run `tla DieHard.tla.ts` to check it. tla-ts writes the TLA+ module to a temporary folder and checks it with `DieHard.cfg`, as TLC does. A trace names the lines of the generated module, not of the `.tla.ts` file.

### Use the module from TLA+

Run `tla translate DieHard.tla.ts` to write `DieHard.tla` next to the file. A `.tla` file can then extend it, such as a model for TLC or a proof for `tla tlapm`. A program can name it in `@refines`.

Run the command again after you change the `.tla.ts` file. It replaces a module that it wrote, and stops with an error at a `.tla` file that it didn't write.

### Names

A definition or a field of `State` keeps its name in TLA+. tla-ts stops with an error at a name that TLA+ already uses, such as `IF` or `Len`.

## What you can't write

- **Proofs**: the language has no `BY` or `QED`. Write the proof in a `.tla` file that extends the module from `tla translate`.
- **Imported recursion**: a file can define a formula that calls itself, but another `.tla.ts` file can't import it.
- **Selectors**: TLA+ can name a part of a formula, as `F!1` or by its label. Give the part a name of its own.
- **Your own infix symbols**: TLA+ can define `a \prec b`. Write a function with a name.
- **TLC's operators with effects**: `Print`, `TLCGet`, `TLCSet`, `RandomElement` and `JavaTime` have no form here, because they aren't mathematics.

## What a proof assumes

tla-ts prints each assumption that applies to the module:

- Numbers are integers, and no result passes 2^53.
- Only the module's exported functions change its state. Every function that can change exported state needs a contract. tla-ts stops with an error at an exported object, class or returned function whose code can change the module's state.
- The module and its packages load at one fixed time. tla-ts prints this only if code reads the time or a random value as it loads.
- Every caller from outside establishes each precondition.
- Something keeps calling each function that `Fairness` names.

## Code that tla-ts can prove

tla-ts first translates the module's TypeScript to TLA+. If the module uses code that this translation doesn't cover, tla-ts runs the module's code and the code of its packages on values that stand for every input. The module can then do each of these:

- Call an npm package.
- Run statements as it loads.
- Keep private state, such as a cache. The contract doesn't mention it, and the proof covers each value it can hold.

JS.tla then runs the module with `Date.now` and `Math.random` fixed. The proof still covers each time and random value that a function reads.

tla-ts stops with an error at code that it can't run on every input:

- A loop whose number of steps depends on an input, in a module that needs its code run.
- Code that reads the length or the characters of an input string.
- A list, a `Map` or a `Set` that can grow without a limit.
- A change of exported state after the call returns, such as in a timer.
- A callback parameter, in a module that needs its code run.

A contract can't state a rule about private state. If a proof needs one, export the state.
