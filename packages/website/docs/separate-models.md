# Separate models

This page shows how to keep a model in its own `[name].tla.ts` file and import the code under test into it. It also covers classes, async code and services whose requests finish in any order.

## Name the model file

Name a model that is separate from your code `[name].tla.ts`, such as `bank.tla.ts` next to `bank.ts`. The name is a convention. The CLI checks it like any other `.ts` file:

```shell
npx tla bank.tla.ts
```

The CLI also takes a glob. Quote it so your shell passes it through:

```shell
npx tla "*.tla.ts"
```

## Import the code under test

A model can import functions and types from other files. This is the code, in `bank.ts`:

```ts
export type Owner = "alice" | "bob";

export interface Balances {
  alice: number;
  bob: number;
}

export const withdraw = (balances: Balances, from: Owner, amount: number): Balances => ({
  ...balances,
  [from]: balances[from] - amount,
});

export const deposit = (balances: Balances, to: Owner, amount: number): Balances => ({
  ...balances,
  [to]: balances[to] + amount,
});
```

This is the model, in `bank.tla.ts`. It holds the state and calls the code:

```ts
import { deposit, withdraw, type Owner } from "./bank.ts";

let balances = { alice: 2, bob: 2 };

export const transfer = (from: Owner, to: Owner, amount: 1 | 2) => {
  balances = deposit(withdraw(balances, from, amount), to, amount);
};

export const noOverdraft = () => balances.alice >= 0 && balances.bob >= 0;
```

TLA-ts calls the functions the model file exports. Here that is `transfer` as an action and `noOverdraft` as an invariant. It runs `withdraw` and `deposit` only through `transfer`.

The run fails inside the imported code:

```text
Error: Invariant noOverdraft is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
balances = [alice |-> 2, bob |-> 2]

State 2: <transfer("bob","alice",1) line 937, col 31 to line 937, col 90 of module ProgramCode>
balances = [alice |-> 3, bob |-> 1]

State 3: <transfer("bob","alice",2) line 937, col 31 to line 937, col 90 of module ProgramCode>
balances = [alice |-> 5, bob |-> -1]
```

`withdraw` doesn't check the balance, so its caller must. Add `if (balances[from] < amount) return;` as the first line of `transfer`. The run passes with 5 distinct states.

## Write import paths that Node resolves

The import above ends in `.ts`. Without a `tsconfig.json`, an import with no extension fails as it does in Node:

```text
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/app/bank' imported from /app/bank.tla.ts
```

With this `tsconfig.json` in the folder, `from "./bank"` resolves and the run gives the same trace:

```text
{ "compilerOptions": { "module": "preserve", "moduleResolution": "bundler", "strict": true } }
```

## Keep the state in the model file

State that lives in an imported file still counts. The search tells its states apart and the result is right. The trace doesn't name the variable, though. This model reads a counter that `counter.ts` keeps in its own top-level `let`:

```ts
import { getCount, increment } from "./counter.ts";

export const bump = () => {
  if (getCount() >= 3) return;
  increment();
};

export const small = () => getCount() < 3;
```

```text
Error: Invariant small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
heap = 996

State 2: <bump line 711, col 9 to line 711, col 43 of module ProgramCode>
heap = 996
```

The trace lists the calls but prints `heap = 996` in place of the count. Declare the state as a `let` in the model file and pass it to the code, as `bank.tla.ts` does.

## Classes

State can be an instance of a class. This model fails after `withdraw(1)` and `withdraw(2)`, and the trace prints the instance as `[balance |-> -1]`:

```ts
class Account {
  balance = 2;

  withdraw(amount: number) {
    this.balance -= amount;
  }
}

let account = new Account();

export const withdraw = (amount: 1 | 2) => {
  account.withdraw(amount);
};

export const noOverdraft = () => account.balance >= 0;
```

### Export a class

You can also export the class itself. TLA-ts makes one instance and calls each public method as an action, in every order. If the constructor takes parameters, TLA-ts tries every argument list for it too. This `History` keeps the last two entries:

```ts
export class History {
  private entries: string[] = [];
  private index = 0;

  push(entry: "a" | "b") {
    if (this.entries.length === 2) this.entries.shift();
    this.entries.push(entry);
    this.index = this.entries.length - 1;
  }

  undo() {
    if (this.index >= 0) this.index -= 1;
  }

  current() {
    return this.entries.length === 0 ? "" : this.entries[this.index].toUpperCase();
  }
}
```

The run fails with status 14 when `current` reads past the start of the list:

```text
Error: The first argument of Assert evaluated to FALSE; the second argument was:
"TypeError: Cannot read properties of undefined (reading 'toUpperCase')"
Error: The behavior up to this point is:
State 1: <Initial predicate>
History$this = [index |-> 0, entries |-> <<>>]

State 2: <History_push("a") line 1026, col 24 to line 1026, col 72 of module ProgramCode>
History$this = [index |-> 0, entries |-> <<"a">>]

State 3: <History_undo line 1034, col 17 to line 1034, col 58 of module ProgramCode>
History$this = [index |-> -1, entries |-> <<"a">>]
```

Change the guard in `undo` to `this.index > 0` and the run passes with 11 distinct states.

TLA-ts also calls static methods, getters, inherited methods, overloaded methods, and fields that hold a function. The call of an overloaded method uses its overload with the most parameters. A getter counts as a method with no parameters. If a static method and another method share a name, TLA-ts prints the static one as `static Point.same`.

TLA-ts doesn't call these members, and it prints a line about each public one:

- Setters
- Methods with a symbol as a name, such as `[Symbol.iterator]`
- Methods from a built-in class such as `Map`, or from an installed package

To check one, call it from a method or an exported function. TLA-ts never calls a private or protected member itself.

A method or getter that returns a boolean isn't an invariant. TLA-ts only checks that it doesn't throw. To check a rule about the instance, hold it in a `let` and export a function, as in the `Account` model.

## Async functions

TLA-ts calls an exported `async` function as one action. The call runs until it awaits a timer, an immediate, or a promise that only another action settles. Other actions can then run before the rest of the function does.

No other action runs at any other `await`, such as one on the promise of another `async` function. The check can't find a race across such an `await`.

You have three ways to find a race: wait for a timer, split the function by hand, or check a directory as a service.

### Wait for a timer

A timer stands for work that takes time. This `save` waits for one before it stores the draft:

```ts
let draft = 0;
let saved = 0;
let isDirty = false;

export const edit = (value: 1 | 2) => {
  draft = value;
  isDirty = true;
};

export const save = async () => {
  const pending = draft;
  await new Promise((resolve) => setTimeout(resolve, 100));
  saved = pending;
  isDirty = false;
};

export const cleanMeansSaved = () => isDirty || saved === draft;
```

The run finds an edit that lands before the timer fires. The rest of `save` is the step `Timer("save")`:

```text
Error: Invariant cleanMeansSaved is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
/\ draft = 0
/\ saved = 0
/\ isDirty = FALSE

State 2: <save line 1005, col 9 to line 1005, col 42 of module ProgramCode>
/\ draft = 0
/\ saved = 0
/\ isDirty = FALSE

State 3: <edit(1) line 1000, col 16 to line 1000, col 56 of module ProgramCode>
/\ draft = 1
/\ saved = 0
/\ isDirty = TRUE

State 4: <Timer("save") line 1105, col 18 to line 1105, col 65 of module ProgramCode>
/\ draft = 1
/\ saved = 0
/\ isDirty = FALSE
```

The callback of a plain `setTimeout` or `setImmediate` also runs as its own step. Two timers fire in each order that Node allows, so a timer of 10 ms never fires after a timer of 20 ms that was set later.

At most 2 calls of each function wait at once. When the check leaves out another call, a line names the function. Pass `-calls 3` to try 3. With `-checkTypes`, a callback runs at the end of the call that set the timer, before any other action.

### Split the function

Model the function as one action per part between its `await`s. Other actions can then run between the parts, which is where races come from. This model splits the same save into `beginSave` and `finishSave`:

```ts
let draft = 0;
let saved = 0;
let pending: number | null = null;
let isDirty = false;

export const edit = (value: 1 | 2) => {
  draft = value;
  isDirty = true;
};

export const beginSave = () => {
  if (pending !== null) return;
  pending = draft;
};

export const finishSave = () => {
  if (pending === null) return;
  saved = pending;
  pending = null;
  isDirty = false;
};

export const cleanMeansSaved = () => isDirty || saved === draft;
```

The run finds an edit that lands while the save is pending:

```text
Error: Invariant cleanMeansSaved is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
/\ draft = 0
/\ saved = 0
/\ pending = Null
/\ isDirty = FALSE

State 2: <beginSave line 956, col 14 to line 956, col 55 of module ProgramCode>
/\ draft = 0
/\ saved = 0
/\ pending = 0
/\ isDirty = FALSE

State 3: <edit(1) line 948, col 16 to line 948, col 64 of module ProgramCode>
/\ draft = 1
/\ saved = 0
/\ pending = 0
/\ isDirty = TRUE

State 4: <finishSave line 964, col 15 to line 964, col 56 of module ProgramCode>
/\ draft = 1
/\ saved = 0
/\ pending = Null
/\ isDirty = FALSE
```

`finishSave` clears `isDirty` after an edit it didn't save.

### Check a directory as a service

Pass a directory and TLA-ts keeps your `async` functions whole. It starts each exported `async` function as a call, runs several calls at once, and finishes their requests in every order.

TLA-ts needs to know where a call waits. Write a stand-in for your database or API client with `request` from `tla-ts:io`. It takes a label and the effect to run when the request finishes. This is `store.ts`:

```ts
import { request } from "tla-ts:io";

let stock = 1;
let sold = 0;

export const readStock = () => request("read stock", () => stock);

export const sell = () =>
  request("sell", () => {
    stock -= 1;
    sold += 1;
  });

export const countSold = () => sold;
```

`tla-ts:io` exists only during a check, so keep it out of the code you ship. This is the service, in `src/shop.ts`:

```ts
import { countSold, readStock, sell } from "../store.ts";

export const buy = async () => {
  const stock = await readStock();
  if (stock === 0) return false;
  await sell();
  return true;
};

export const neverOversold = () => countSold() <= 1;
```

```shell
npx tla src
```

The run fails with status 12, because two calls both read a stock of 1. The trace lists the running calls, what the finished calls returned, the open requests and the variables of `store.ts`. These are its last four states:

```text
State 4: <CompleteRequest line 1273, col 20 to line 1273, col 177 of module ProgramCode>
/\ running = <<"shop.buy()", "shop.buy()">>
/\ returned = <<>>
/\ openRequests = <<"read stock", "sell">>
/\ store.stock = 1
/\ store.sold = 0

State 5: <CompleteRequest line 1273, col 20 to line 1273, col 177 of module ProgramCode>
/\ running = <<"shop.buy()", "shop.buy()">>
/\ returned = <<>>
/\ openRequests = <<"sell", "sell">>
/\ store.stock = 1
/\ store.sold = 0

State 6: <CompleteRequest line 1273, col 20 to line 1273, col 177 of module ProgramCode>
/\ running = <<"shop.buy()">>
/\ returned = <<"shop.buy() returns TRUE">>
/\ openRequests = <<"sell">>
/\ store.stock = 0
/\ store.sold = 1

State 7: <CompleteRequest line 1273, col 20 to line 1273, col 177 of module ProgramCode>
/\ running = <<>>
/\ returned = <<"shop.buy() returns TRUE">>
/\ openRequests = <<>>
/\ store.stock = -1
/\ store.sold = 2
```

To fix it, read and sell in one request. With the check inside the effect of a single `request`, the run passes with 13 distinct states.

Keep the state behind the requests finite. TLA-ts starts new calls for as long as they change it.

TLA-ts runs at most 2 calls of each function at once. Pass `-calls 3` to try 3. It also fails the run if no one-at-a-time order of the calls gives the results they returned, even without an invariant. A service can't be checked with `-simulate` or `-dfid`.

For a longer walk through a bug of this kind, read [Finding a race](/docs/finding-a-race).
