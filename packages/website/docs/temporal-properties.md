# Temporal properties

Functions of the `TLA` object state rules about steps, about the future and about what a check searches. This page shows each one on a small model.

## The functions

Import `TLA` from `tla`, then pass it the function that states the rule:

```ts
import { TLA } from "tla";
```

`npx tla file.ts` reads these calls without an install. Run `npm install tla` to get their types in your editor and to run the file yourself. The calls check nothing when your program runs, and Vite leaves them out of a production build.

| Call                             | Description                                                            |
| -------------------------------- | ---------------------------------------------------------------------- |
| `TLA.always(fn)`                 | `fn` returns `true` for every step. It takes the state before the step |
| `TLA.eventually(fn)`             | `fn` returns `true` at some point                                      |
| `TLA.always(TLA.eventually(fn))` | `fn` returns `true` again and again, forever                           |
| `TLA.eventually(TLA.always(fn))` | From some point on, `fn` returns `true` forever                        |
| `TLA.leadsTo(fn, other)`         | After `fn` returns `true`, `other` returns `true` too                  |
| `TLA.fair(action)`               | TLA-ts ignores runs that could call the action forever but never do    |
| `TLA.strongFair(action)`         | The same, where other steps keep switching the action off              |
| `TLA.constraint(fn)`             | TLA-ts doesn't search past states where `fn` returns `false`           |
| `TLA.constraint((before) => …)`  | TLA-ts drops steps where the function returns `false`                  |
| `TLA.view(fn)`                   | Two states where `fn` returns equal values count as one                |
| `TLA.symmetric<Type>()`          | States that differ by a permutation of the type's members count as one |
| `TLA.refines(path, fn)`          | The model does what an abstract `.tla` or `.tla.ts` model allows       |

## A liveness property fails when the model can stall

An invariant says a bad state is never reached. A liveness property says a good state is reached at some point. `TLA.eventually` states one:

```ts
import { TLA } from "tla";

let status: "queued" | "running" | "done" = "queued";

export const start = () => {
  if (status !== "queued") return;
  status = "running";
};

export const finish = () => {
  if (status !== "running") return;
  status = "done";
};

export const finishes = TLA.eventually(() => status === "done");
```

Every path through `start` and `finish` ends in `"done"`. The run still fails:

```text
Error: Temporal property finishes was violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
status = "queued"

State 2: <start line 890, col 10 to line 890, col 51 of module ProgramCode>
status = "running"

State 3: Stuttering
```

`Stuttering` means the state stays the same forever. Nothing in the file says that `finish` is ever called. A job that starts and never finishes is a legal run of this model.

## Fairness rules out the stalled runs

Fairness is the requirement that an action that can run does run. Pass both actions to `TLA.fair`:

```ts
export const start = () => {
  if (status !== "queued") return;
  status = "running";
};
TLA.fair(start);

export const finish = () => {
  if (status !== "running") return;
  status = "done";
};
TLA.fair(finish);
```

The run passes with 3 distinct states. Pass only `finish` and the run fails with `State 2: Stuttering` after the initial state, because `start` may never be called.

Add `TLA.fair` only where the real system gives that guarantee. A scheduler that retries gives it. A user who may never click doesn't.

## Strong fairness for an action that can't always run

`TLA.fair` covers an action that can run from some point on without a break. It doesn't cover an action that other steps keep switching off:

```ts
import { TLA } from "tla";

let server: "up" | "down" = "up";
let isSent = false;

export const flap = () => {
  server = server === "up" ? "down" : "up";
};
TLA.fair(flap);

export const send = () => {
  if (server === "down" || isSent) return;
  isSent = true;
};
TLA.fair(send);

export const delivers = TLA.eventually(() => isSent);
```

```text
Error: Temporal property delivers was violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
/\ server = "up"
/\ isSent = FALSE

State 2: <flap line 892, col 9 to line 892, col 50 of module ProgramCode>
/\ server = "down"
/\ isSent = FALSE

Back to state 1: <flap line 892, col 9 to line 892, col 50 of module ProgramCode>
```

`Back to state 1` means the run loops. The server flaps forever and `send` is never called. Replace `TLA.fair(send)` with `TLA.strongFair(send)` and the run passes. Strong fairness requires the call when the action can run again and again, even with breaks.

## Repeating and settling

`TLA.always(TLA.eventually(…))` and `TLA.eventually(TLA.always(…))` differ on a loop:

```ts
import { TLA } from "tla";

let light: "red" | "green" = "red";

export const toggle = () => {
  light = light === "red" ? "green" : "red";
};
TLA.fair(toggle);

export const turnsGreen = TLA.always(TLA.eventually(() => light === "green"));

export const staysGreen = TLA.eventually(TLA.always(() => light === "green"));
```

```text
Error: Temporal property staysGreen was violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
light = "red"

State 2: <toggle line 866, col 11 to line 866, col 52 of module ProgramCode>
light = "green"

Back to state 1: <toggle line 866, col 11 to line 866, col 52 of module ProgramCode>
```

`turnsGreen` holds, because the light is green again and again. A run with only that property passes. `staysGreen` fails, because the light never settles on green.

## One state leads to another

`TLA.leadsTo` takes a second function. The second function can be a helper that you don't export. Add this to the job model with both `TLA.fair` calls:

```ts
const isDone = () => status === "done";

export const isRunning = TLA.leadsTo(() => status === "running", isDone);
```

The run passes. Every state where the job is running is followed by a state where it is done.

## A rule about each step

The function that you pass to `TLA.always` takes one parameter, the state before the step. It reads the state after the step from the variables:

```ts
import { TLA } from "tla";

let count = 0;

export const step = (by: 1 | 2) => {
  if (count < 4) count += by;
};

export const reset = () => {
  if (count === 5) count = 0;
};

export const neverDecreases = TLA.always((before: { count: number }) => count >= before.count);
```

```text
Error: Action property neverDecreases is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <step(1) line 901, col 13 to line 901, col 58 of module ProgramCode>
count = 1

State 3: <step(2) line 901, col 13 to line 901, col 58 of module ProgramCode>
count = 3

State 4: <step(2) line 901, col 13 to line 901, col 58 of module ProgramCode>
count = 5

State 5: <reset line 909, col 10 to line 909, col 51 of module ProgramCode>
count = 0
```

The last step is the one that broke the rule.

## Cut the search with a constraint

`TLA.constraint` limits the search instead of checking a rule. This counter has no upper bound:

```ts
import { TLA } from "tla";

let count = 0;

export const increment = () => {
  count += 1;
};

export const small = TLA.constraint(() => count < 3);

export const notNegative = () => count >= 0;
```

The run passes with 3 distinct states, where `count` is 0, 1 or 2. A bug that needs `count = 3` is outside the search.

Use a constraint instead of a guard such as `if (count >= 3) return;` where the code has no such limit. A guard changes what the action does, so it hides a bug past the limit from every tool. [A proof](/docs/proving) ignores the constraint and covers every value of `count`.

## Drop steps with a constraint

A constraint that takes the state before the step drops single steps instead of whole states. That state includes imported `const` objects:

```ts
import { TLA } from "tla";
import { Counter } from "./counter.ts";

const counter = new Counter();

export const jump = (delta: 1 | 2 | 5) => {
  if (counter.value + delta <= 5) counter.add(delta);
};

export const smallStep = TLA.constraint(
  (prev: { counter: { value: number } }) => counter.value - prev.counter.value <= 1,
);

export const maxFive = () => counter.value <= 5;
```

The check drops each step that adds more than 1, so it finds 6 distinct states.

## Collapse irrelevant fields with `TLA.view`

Real production code imported into a model often carries telemetry counters, timestamps, log arrays, or random nonces that multiply the state space without affecting correctness. `TLA.view` projects the concrete heap down to the abstract state TLA-ts uses to deduplicate visited states, while invariants and actions still run against the real concrete objects:

```ts
import { TLA } from "tla";
import { Repo } from "./repo.ts";

type Author = "alice" | "bob";
type Nonce = "n1" | "n2";

const repo = new Repo();

export const commit = (author: Author, nonce: Nonce) => {
  repo.commit(author, nonce);
};

export const view = TLA.view(() => ({
  count: repo.commits.length,
  authors: new Set(repo.commits.map((c) => c.author)),
}));

export const bounded = () => repo.commits.length <= 2;
```

Two concrete states that differ only in timestamps, nonces, or debug counters share the same `TLA.view` value and collapse into one explored state.

TLA-ts compares the returned values by their content, and private fields, closure variables and an object's class count as content. Some differences don't count:

- Whether two places hold the same object or two equal ones.
- The order of a Set, a Map or an object's keys.
- A class's static fields.
- The module variables that a function reads.

If a check depends on one of them, return it as its own field, such as `isShared: a === b`. Within a private field or a closure, the first two do count.

A view can't return a time from the host's clock or a value made from `Math.random`. The check stops and says so.

## Collapse interchangeable values with `TLA.symmetric`

Pass a union of distinct string literals to `TLA.symmetric` to tell TLA-ts that its members are interchangeable (such as user IDs, node IDs, or keys). TLA-ts checks one representative per permutation orbit, cutting the state space by up to _N_!:

```ts
import { TLA } from "tla";
import { UserStore } from "./store.ts";

type User = "u1" | "u2" | "u3";
TLA.symmetric<User>();

const store = new UserStore();

export const activate = (u: User) => {
  if (store.active.size < 3) store.activate(u);
};

export const view = TLA.view(() => ({ active: new Set(store.active) }));

export const maxThree = () => store.active.size <= 3;
```

`TLA.symmetric` works with and without `TLA.view`.

The call is your promise that no code singles out one member. TLA-ts trusts it, as TLC trusts `SYMMETRY`, so a check that names a member, such as `!active.has("u3")`, may miss a violation. TLA-ts notes the first place that names a member of the type, such as `t_sym.ts:5 names "u3"`, and still checks the model up to permutations.

## Check refinement against an abstract model

`TLA.refines` checks that a concrete TypeScript implementation refines an abstract `.tla` specification or an abstract `.tla.ts` contract. The function gives the value of each abstract variable in the concrete state. Concrete steps that leave the mapped abstract state unchanged are allowed as stuttering steps:

```ts
import { TLA } from "tla";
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

export const view = TLA.view(() => ({
  balances: { ...ledger.balances },
  pending: ledger.pending === null ? null : { ...ledger.pending },
}));

export const refinesBank = TLA.refines("./AbstractBank.tla", () => ({
  balances: { ...ledger.balances },
}));
```

You can target either a hand-written `.tla` file or another `.tla.ts` model. To name a `Spec` operator, write `TLA.refines("./AbstractBank.tla", "Spec", fn)`. TLA-ts reads the `CONSTANT` and `SPECIFICATION` lines of a `.cfg` file next to the `.tla` file.

Next, read [Reading a failure](/docs/reading-a-failure) for the parts of these outputs line by line.
