# Find a race condition

This guide models a check-then-act race, where two clients read a balance and then write it back. You run TLA-ts to get the interleaving that loses a deposit, then fix the write and run it again.

## The bug you're looking for

A deposit reads the balance, adds 1, and writes the result. Two clients, `alice` and `bob`, each deposit once. The balance starts at 0, so it must end at 2.

The deposit has two steps, and another client can act between them. To let TLA-ts try that, write each step as its own exported action. TLA-ts calls every action from every state, so it tries every order of the four calls.

## Model the deposit

Create `deposit.ts`:

```ts
type Client = "alice" | "bob";

let balance = 0;
let seen: { alice: number | null; bob: number | null } = { alice: null, bob: null };
let done = { alice: false, bob: false };

export const read = (client: Client) => {
  if (done[client] || seen[client] !== null) return;
  seen[client] = balance;
};

export const write = (client: Client) => {
  const value = seen[client];
  if (value === null) return;
  balance = value + 1;
  seen[client] = null;
  done[client] = true;
};

export const countsEveryDeposit = () => !(done.alice && done.bob) || balance === 2;
```

The model has three state variables:

- `balance` is the shared value.
- `seen` holds the balance each client read and hasn't written yet. `null` means the client holds no read.
- `done` records which clients finished their deposit.

`read` and `write` are the actions. The `client` parameter has two values, so each action is called for `alice` and for `bob`. The early `return` lines say when a call can run. A client reads once, and writes only after a read.

`countsEveryDeposit` is the invariant. It says that once both clients are done, the balance is 2.

## Run the model

```shell
npx tla deposit.ts
```

```text
TLC2 Version 0.0.25 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 97 and seed 6018519156728443155 with 1 worker on 4 cores with 2240MB heap and 64MB offheap memory [pid: 10827] (Linux 6.12.120+ x64, Node.js 26.15.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file deposit.ts
Starting... (2026-12-24 04:38:44)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-24 04:38:44.
Error: Invariant countsEveryDeposit is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
/\ balance = 0
/\ seen = [alice |-> Null, bob |-> Null]
/\ done = [alice |-> FALSE, bob |-> FALSE]

State 2: <read("alice") line 966, col 17 to line 966, col 66 of module ProgramCode>
/\ balance = 0
/\ seen = [alice |-> 0, bob |-> Null]
/\ done = [alice |-> FALSE, bob |-> FALSE]

State 3: <read("bob") line 966, col 17 to line 966, col 66 of module ProgramCode>
/\ balance = 0
/\ seen = [alice |-> 0, bob |-> 0]
/\ done = [alice |-> FALSE, bob |-> FALSE]

State 4: <write("alice") line 976, col 20 to line 976, col 71 of module ProgramCode>
/\ balance = 1
/\ seen = [alice |-> Null, bob |-> 0]
/\ done = [alice |-> TRUE, bob |-> FALSE]

State 5: <write("bob") line 976, col 20 to line 976, col 71 of module ProgramCode>
/\ balance = 1
/\ seen = [alice |-> Null, bob |-> Null]
/\ done = [alice |-> TRUE, bob |-> TRUE]

12 states generated, 11 distinct states found, 3 states left on queue.
The depth of the complete state graph search is 5.
Finished in 00s at (2026-12-24 04:38:44)
```

The command exits with status 12.

## Read the interleaving

Each state lists every variable. The output uses TLA+ notation:

- `/\` joins the variables of one state.
- `[alice |-> 0, bob |-> Null]` is the object `{ alice: 0, bob: null }`.
- `TRUE` and `FALSE` are `true` and `false`.

The header of each state names the call that produced it:

1. `read("alice")` stores 0 in `seen.alice`.
2. `read("bob")` stores 0 in `seen.bob`. Both clients now hold the same balance.
3. `write("alice")` sets `balance` to 1.
4. `write("bob")` sets `balance` to 0 + 1, which is 1 again.

In state 5 both clients are done and `balance = 1`. Bob's write used a value that Alice's write had made stale. One deposit is lost.

You didn't write this order down. TLA-ts reached it by calling all four combinations of action and client from each state.

## Fix the write

Make `write` compare the balance with the value the client read. If they differ, drop the read and return, so the client reads again:

```ts
export const write = (client: Client) => {
  const value = seen[client];
  if (value === null) return;
  seen[client] = null;
  if (balance !== value) return;
  balance = value + 1;
  done[client] = true;
};
```

The rest of the file stays the same. In this model the comparison and the assignment sit in one action, so no other call runs between them. Your real code must give the same guarantee, for example with a conditional update in the database.

## Run the fixed model

```shell
npx tla deposit.ts
```

```text
TLC2 Version 0.0.25 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 23 and seed 508975900331749179 with 1 worker on 4 cores with 2240MB heap and 64MB offheap memory [pid: 10842] (Linux 6.12.120+ x64, Node.js 26.15.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file deposit.ts
Starting... (2026-12-24 04:38:45)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-24 04:38:45.
Model checking completed. No error has been found.
  Estimates of the probability that TLC did not check all reachable states
  because two distinct states had the same fingerprint:
  calculated (optimistic):  val = 2.4E-18
15 states generated, 11 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 5.
The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).
Finished in 00s at (2026-12-24 04:38:45)
```

The command exits with status 0. The invariant held in all 11 distinct states.

## Confirm the model still deposits

A model that never finishes a deposit also passes `countsEveryDeposit`. Rule that out with an invariant you expect to fail:

```ts
export const neverTwo = () => balance < 2;
```

Run the file again. The run fails with `Invariant neverTwo is violated` and a 5-state trace that ends at `balance = 2` with both clients done. That trace proves the fixed model can complete both deposits. Remove `neverTwo` once you've seen it.

## Check the async code itself

This model splits the deposit by hand. TLA-ts can also run your `async` functions whole and finish their requests in every order. [Separate models](/docs/separate-models) shows how to check a directory as a service.

## Next step

The invariant here only says what holds once both clients are done. To state that both clients do finish, you need a liveness property. [Temporal properties](/docs/temporal-properties) shows how to write one with `TLA.eventually` and `TLA.fair`.
