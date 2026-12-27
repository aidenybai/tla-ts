# Temporal properties

JSDoc tags state rules about steps, abstract contracts, state-space reduction, and the future, such as `@always`, `@eventually`, `@fair`, `@view`, `@symmetric`, and `@refines`.

## The tags

Write a tag in a JSDoc comment above an exported function (or above a `type` alias for `@symmetric`).

| Tag                    | Description                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `@always`              | The function returns `true` for every step. It takes the state before the step                    |
| `@eventually`          | The function returns `true` at some point                                                         |
| `@alwaysEventually`    | The function returns `true` again and again, forever                                              |
| `@eventuallyAlways`    | From some point on, the function returns `true` forever                                           |
| `@leadsTo other`       | After the function returns `true`, `other` returns `true` too                                     |
| `@fair`, `@strongFair` | TLA-ts ignores runs that could call the action forever but never do                               |
| `@constraint`          | TLA-ts doesn't search past states where the function returns `false`                              |
| `@actionConstraint`    | TLA-ts prunes transitions where the function returns `false` (may take the state before the step) |
| `@view`                | Projects concrete state down to the abstract state used to deduplicate explored states            |
| `@symmetric`           | Marks a union of string literals on a `type` alias as interchangeable (reduces states by N!)      |
| `@refines path [Spec]` | Checks that the model refines an abstract `.tla` or `.tla.ts` contract via the refinement mapping |

## A liveness property fails when the model can stall

An invariant says a bad state is never reached. A liveness property says a good state is reached at some point. `@eventually` states one:

```ts
let status: "queued" | "running" | "done" = "queued";

export const start = () => {
  if (status !== "queued") return;
  status = "running";
};

export const finish = () => {
  if (status !== "running") return;
  status = "done";
};

/** @eventually */
export const finishes = () => status === "done";
```

Every path through `start` and `finish` ends in `"done"`. The run still fails:

```text
Error: Temporal property finishes was violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
status = "queued"

State 2: <start line 885, col 10 to line 885, col 51 of module ProgramCode>
status = "running"

State 3: Stuttering
```

`Stuttering` means the state stays the same forever. Nothing in the file says that `finish` is ever called. A job that starts and never finishes is a legal run of this model.

## Fairness rules out the stalled runs

Fairness is the requirement that an action that can run does run. Tag both actions with `@fair`:

```ts
/** @fair */
export const start = () => {
  if (status !== "queued") return;
  status = "running";
};

/** @fair */
export const finish = () => {
  if (status !== "running") return;
  status = "done";
};
```

The run passes with 3 distinct states. Tag only `finish` and the run fails with `State 2: Stuttering` after the initial state, because `start` may never be called.

Add `@fair` only where the real system gives that guarantee. A scheduler that retries gives it. A user who may never click doesn't.

## Strong fairness for an action that can't always run

`@fair` covers an action that can run from some point on without a break. It doesn't cover an action that other steps keep switching off:

```ts
let server: "up" | "down" = "up";
let isSent = false;

/** @fair */
export const flap = () => {
  server = server === "up" ? "down" : "up";
};

/** @fair */
export const send = () => {
  if (server === "down" || isSent) return;
  isSent = true;
};

/** @eventually */
export const delivers = () => isSent;
```

```text
Error: Temporal property delivers was violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
/\ server = "up"
/\ isSent = FALSE

State 2: <flap line 887, col 9 to line 887, col 50 of module ProgramCode>
/\ server = "down"
/\ isSent = FALSE

Back to state 1: <flap line 887, col 9 to line 887, col 50 of module ProgramCode>
```

`Back to state 1` means the run loops. The server flaps forever and `send` is never called. Change the tag on `send` to `@strongFair` and the run passes. Strong fairness requires the call when the action can run again and again, even with breaks.

## Repeating and settling

`@alwaysEventually` and `@eventuallyAlways` differ on a loop:

```ts
let light: "red" | "green" = "red";

/** @fair */
export const toggle = () => {
  light = light === "red" ? "green" : "red";
};

/** @alwaysEventually */
export const turnsGreen = () => light === "green";

/** @eventuallyAlways */
export const staysGreen = () => light === "green";
```

```text
Error: Temporal property staysGreen was violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
light = "red"

State 2: <toggle line 861, col 11 to line 861, col 52 of module ProgramCode>
light = "green"

Back to state 1: <toggle line 861, col 11 to line 861, col 52 of module ProgramCode>
```

`turnsGreen` holds, because the light is green again and again. A run with only that property passes. `staysGreen` fails, because the light never settles on green.

## One state leads to another

`@leadsTo` names a second function. The second function can be a helper that you don't export. Add this to the job model with both `@fair` tags:

```ts
const isDone = () => status === "done";

/** @leadsTo isDone */
export const isRunning = () => status === "running";
```

The run passes. Every state where the job is running is followed by a state where it is done.

## A rule about each step

An `@always` function takes one parameter, the state before the step. It reads the state after the step from the variables:

```ts
let count = 0;

export const step = (by: 1 | 2) => {
  if (count < 4) count += by;
};

export const reset = () => {
  if (count === 5) count = 0;
};

/** @always */
export const neverDecreases = (before: { count: number }) => count >= before.count;
```

```text
Error: Action property neverDecreases is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <step(1) line 896, col 13 to line 896, col 58 of module ProgramCode>
count = 1

State 3: <step(2) line 896, col 13 to line 896, col 58 of module ProgramCode>
count = 3

State 4: <step(2) line 896, col 13 to line 896, col 58 of module ProgramCode>
count = 5

State 5: <reset line 904, col 10 to line 904, col 51 of module ProgramCode>
count = 0
```

The last step is the one that broke the rule.

## Cut the search with a constraint

`@constraint` limits the search instead of checking a rule. This counter has no upper bound:

```ts
let count = 0;

export const increment = () => {
  count += 1;
};

/** @constraint */
export const small = () => count < 3;

export const notNegative = () => count >= 0;
```

The run passes with 3 distinct states, where `count` is 0, 1 or 2. A bug that needs `count = 3` is outside the search.

Use a constraint instead of a guard such as `if (count >= 3) return;` where the code has no such limit. A guard changes what the action does, so it hides a bug past the limit from every tool. [A proof](/docs/proving) ignores the constraint and covers every value of `count`.

## Prune transitions with `@actionConstraint`

`@actionConstraint` prunes individual transitions instead of whole states. Like `@always`, it may take the state before the step as one parameter (including imported `const` objects):

```ts
import { Counter } from "./counter.ts";

const counter = new Counter();

export const jump = (delta: 1 | 2 | 5) => {
  if (counter.value + delta <= 5) counter.add(delta);
};

/** @actionConstraint */
export const smallStep = (prev: { counter: { value: number } }) =>
  counter.value - prev.counter.value <= 1;

export const maxFive = () => counter.value <= 5;
```

Transitions that jump by more than 1 are dropped before exploring further, keeping the search to 6 distinct states.

## Collapse irrelevant fields with `@view`

Real production code imported into a model often carries telemetry counters, timestamps, log arrays, or random nonces that multiply the state space without affecting correctness. `@view` projects the concrete heap down to the abstract state TLA-ts uses to deduplicate visited states, while invariants and actions still run against the real concrete objects:

```ts
import { Repo } from "./repo.ts";

type Author = "alice" | "bob";
type Nonce = "n1" | "n2";

const repo = new Repo();

export const commit = (author: Author, nonce: Nonce) => {
  repo.commit(author, nonce);
};

/** @view */
export const view = () => ({
  count: repo.commits.length,
  authors: new Set(repo.commits.map((c) => c.author)),
});

export const bounded = () => repo.commits.length <= 2;
```

Two concrete states that differ only in timestamps, nonces, or debug counters share the same `@view` value and collapse into one explored state.

## Collapse interchangeable values with `@symmetric`

Tag a union of distinct string literals with `@symmetric` to tell TLA-ts that its members are interchangeable (such as user IDs, node IDs, or keys). TLA-ts checks one representative per permutation orbit, cutting the state space by up to _N_!:

```ts
import { UserStore } from "./store.ts";

/** @symmetric */
type User = "u1" | "u2" | "u3";

const store = new UserStore();

export const activate = (u: User) => {
  if (store.active.size < 3) store.activate(u);
};

/** @view */
export const view = () => ({ active: new Set(store.active) });

export const maxThree = () => store.active.size <= 3;
```

`@symmetric` works both standalone (canonicalizing imported heaps automatically) and combined with `@view`.

The tag is your promise that no code singles out one member. TLA-ts trusts it, as TLC trusts `SYMMETRY`, so a check that names a member, such as `!active.has("u3")`, may miss a violation. TLA-ts notes the first place that names a member of a tagged type, such as `t_sym.ts:5 names "u3"`, and still checks the model up to permutations.

## Prove refinement against an abstract contract with `@refines`

`@refines` checks that a concrete TypeScript implementation refines an abstract `.tla` specification or an abstract `.tla.ts` contract. The tagged function defines the refinement mapping from concrete state to the abstract state's variables; concrete steps that leave the mapped abstract state unchanged are allowed as stuttering steps:

```ts
import { TwoPhaseLedger, type Account } from "./ledger.ts";

const ledger = new TwoPhaseLedger({ a: 2, b: 2 });

export const begin = (from: Account, to: Account, amt: 1 | 2) => {
  ledger.begin(from, to, amt);
};

export const commit = () => {
  ledger.commit();
};

export const rollback = () => {
  ledger.rollback();
};

/** @view */
export const view = () => ({
  balances: { ...ledger.balances },
  pending: ledger.pending === null ? null : { ...ledger.pending },
});

/** @refines ./AbstractBank.tla */
export const refinesBank = () => ({
  balances: { ...ledger.balances },
});
```

You can target either a hand-written `.tla` file (optionally naming a `Spec` operator such as `@refines ./AbstractBank.tla Spec`; sibling `.cfg` `CONSTANT` and `SPECIFICATION` lines are loaded automatically) or another `.tla.ts` model.

Next, read [Reading a failure](/docs/reading-a-failure) for the parts of these outputs line by line.
