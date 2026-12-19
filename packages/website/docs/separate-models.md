# Separate models

This page shows how to keep a model in its own `[name].tla.ts` file and import the code under test into it. It also covers classes and async code.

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

State 2: <transfer("bob","alice",1) line 606, col 31 to line 606, col 82 of module ProgramCode>
balances = [alice |-> 3, bob |-> 1]

State 3: <transfer("bob","alice",2) line 606, col 31 to line 606, col 82 of module ProgramCode>
balances = [alice |-> 5, bob |-> -1]
```

`withdraw` doesn't check the balance, so its caller must. Add `if (balances[from] < amount) return;` as the first line of `transfer`. The run passes with 5 distinct states.

## Write import paths that Node resolves

The import above ends in `.ts`. Without a `tsconfig.json`, an import with no extension fails as it does in Node:

```text
Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'bank' imported from bank.tla.ts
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
heap = 995

State 2: <bump line 551, col 9 to line 551, col 43 of module ProgramCode>
heap = 995
```

The trace lists the calls but prints `heap = 995` in place of the count. Declare the state as a `let` in the model file and pass it to the code, as `bank.tla.ts` does.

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

## Async functions

TLA-ts calls an exported `async` function as one action. The call runs to its end, through every `await`, in one step. No other action runs between its `await`s, unless the function awaits a promise that only another action settles. So the check can't find a race across such an `await`.

To find one, model the function as one action per part between its `await`s. Other actions can then run between the parts, which is where races come from. This model splits a save into `beginSave` and `finishSave`:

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

State 2: <beginSave line 808, col 14 to line 808, col 55 of module ProgramCode>
/\ draft = 0
/\ saved = 0
/\ pending = 0
/\ isDirty = FALSE

State 3: <edit(1) line 800, col 16 to line 800, col 64 of module ProgramCode>
/\ draft = 1
/\ saved = 0
/\ pending = 0
/\ isDirty = TRUE

State 4: <finishSave line 816, col 15 to line 816, col 56 of module ProgramCode>
/\ draft = 1
/\ saved = 0
/\ pending = Null
/\ isDirty = FALSE
```

`finishSave` clears `isDirty` after an edit it didn't save.

For a longer walk through a bug of this kind, read [Finding a race](/docs/finding-a-race).
