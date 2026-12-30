# Limits

A passing run leaves four things unsaid. This page covers bugs outside the bounds, models too large to search, code TLA-ts skips, and rules you never wrote down.

## A bug outside the bounds isn't found

TLA-ts tries a finite list of values for each type. A `number` parameter takes the integers from -3 to 3. A bug that needs another value stays hidden:

```ts
let level = 0;

export const setLevel = (next: number) => {
  level = next;
};

export const belowFive = () => level < 5;
```

`setLevel(5)` breaks `belowFive`. The run passes anyway:

```text
50 states generated, 7 distinct states found, 0 states left on queue.
```

The 7 states are the levels from -3 to 3. Change the type to `next: 0 | 5 | 100` and the run fails:

```text
Error: Invariant belowFive is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
level = 0

State 2: <setLevel(5) line 847, col 19 to line 847, col 66 of module ProgramCode>
level = 5
```

A pass means no violation exists within the values TLA-ts tried. [Types and bounds](/docs/types-and-bounds) lists those values. Put the boundary values of your code into the types as literals.

A proof has no such range. `npx tla tlapm level.ts` proves an invariant for every integer, or shows the step it can't prove. [Proving TLA+ and TypeScript](/docs/proving) covers what it needs and which code it can't handle.

TLA-ts also calls a function with the values of a `Set`, a `Map` or an array that the function looks its parameter up in, such as `known.has(id)`. If the function looks up part of the parameter, such as `known.has(item.id)`, a line names the function and the collection instead. It does the same for a parameter that a constructor looks up, or that the function stores in a variable of the file for a later lookup. These lookups get no line: one in a constructor that `super(...)` calls, one of a class field, such as `known.has(this.id)`, and one of a stored property that the program writes as `state["id"]` or reads as `const { id } = state`. A value that the function computes first, such as `known.has(hash(id))`, gets neither the calls nor a line.

## The state count grows with every type you widen

TLA-ts visits every reachable state, so the run time follows the number of states. This queue holds up to 3 items:

```ts
let queue: number[] = [];

export const push = (item: 0 | 1) => {
  if (queue.length >= 3) return;
  queue.push(item);
};

export const pop = () => {
  if (queue.length === 0) return;
  queue.shift();
};

export const bounded = () => queue.length <= 3;
```

The distinct state count for four versions of the file:

| Values of `item`    | Longest queue | Distinct states |
| ------------------- | ------------- | --------------- |
| 2 literals, 0 and 1 | 3             | 15              |
| 4 literals, 0 to 3  | 3             | 85              |
| `number`, 7 values  | 3             | 400             |
| `number`, 7 values  | 5             | 19,608          |

The first row finished in 1.0 s and the last row in 1.5 s on a 4-core Linux machine. Each extra item value and each extra slot multiplies the count. Keep each type as narrow as the bug you are looking for allows.

## State that never stops growing

A model needs a finite number of states. This counter has no guard:

```ts
let count = 0;

export const increment = () => {
  count += 1;
};
```

TLA-ts rejects it before the search:

```text
TlaTypeScriptError: endless.ts:4:3 tla-ts can't check a model whose states never end: an action counts count on at each step, and the model checks nothing that could stop it
```

Add an invariant such as `count >= 0` and the search runs. It stops with an error after 20 steps:

```text
Error: The first argument of Assert evaluated to FALSE; the second argument was:
"tla-ts can't check a model whose states never end: an action counts count on at each step, and the check stopped after every state within 20 steps"
```

TLA-ts recognizes this counting pattern. A model whose state grows another way can run until you stop it. Give every action that grows the state a guard, or cut the search with `TLA.constraint` from [Temporal properties](/docs/temporal-properties).

An exported class has a limit instead. If its methods can change state and the check passes 1,000 states, TLA-ts stops and leaves the class out. It then checks the other exports and exits with code 75. When static members make the states grow, TLA-ts leaves out only the static members and still checks the instance. The library's `check` function and the playground don't check the rest of the file. They stop at the limit with an error. To check more states, pass `TLA.constraint` a function that takes an instance, such as `(cart: Cart) => cart.size < 5`, and returns `true` for each state you want. For static fields, pass it a function without parameters, such as `() => Cart.count < 5`.

## Code TLA-ts doesn't call

TLA-ts prints a line for each exported function it skips, and it still checks the rest. These are three of the reasons, each from a real run:

```text
tla-ts calls no steps: it is a generator
tla-ts calls no record: its parameter payload is any, whose values tla-ts can't list
tla-ts calls no takeThree: its parameters make 64,000,000 argument lists, more than the 1,000,000 it lists
```

When at least one function is still checked, the run ends with a count and exits with status 0:

```text
tla-ts checks 2 of the 3 functions that steps.ts exports: the lines above say why it calls none of the others
```

When no function is left, the run says so and exits with status 75:

```text
tla-ts can't check any export of any.ts: it calls no function that it exports, for the reasons above
```

The library's `check` function returns the status `"error"` for such a file. Its `failure.message` holds the reasons and this line.

A file that TLA-ts can't turn into a model fails with a `TlaTypeScriptError`, the file position and exit status 255. A misspelled tag is one case:

```text
TlaTypeScriptError: typo.ts:3:5 Unknown tag: @fiar
```

An exported class or object gets a line that names each member TLA-ts skips:

```text
tla-ts calls no set value or [Symbol.iterator] of Form
```

A function that other code makes, such as `debounce(save)`, needs a type on its export. TLA-ts calls `export const save: () => void = debounce(write)`, but not the same export without `: () => void`. It also doesn't call a function that a destructuring declares, and it doesn't run an Effect:

```text
tla-ts calls no save: tla-ts doesn't see its code, and its export declares no type
tla-ts calls no GET: a destructuring declares it
tla-ts runs no reserve: it is an Effect
tla-ts calls cancel, but doesn't run the Effect it returns
```

A function that runs the Effect, such as `() => Effect.runSync(reserve)`, lets TLA-ts find a violation in it. When there is none, such a check may run out of memory, because Effect numbers each run. No line names an export that another one of your exports uses this way.

The members of an exported object get the same lines. TLA-ts also names a Layer, a package's function that you export again, and an export of type `any`:

```text
tla-ts runs no reserve of desk: it is an Effect
tla-ts builds no live: it is a Layer
tla-ts calls no debounce: its code is in a package
tla-ts can't tell whether handler is a function: its type is any
```

When you export an object that a package makes, such as `new Queue(…)`, TLA-ts calls none of its methods. A line says so only if your code gives the object a function, as in `new Queue({ run: save })`, or as in `queue.on("done", save)` at the top level of a module. An object without such a function gets no line.

TLA-ts doesn't call a function, method, or getter of a value that your function returns. It prints a line only for the methods, and for a returned function that keeps state. It also builds new arguments for each call, so it never changes an object after the call that took it. It passes one object as two arguments, but builds no object that has the fields of two types, and never passes a method its own object. A line names up to three laws and contracts where that could matter, but no function. No line tells you that it never passes one object as three arguments of a function, as two arguments of a rest parameter such as `...keys: Key[]`, twice in an array, as an argument and a field of another argument, as a field of two arguments, as two fields of one argument, or as a function and an object.

On a React component, TLA-ts fires clicks, submits and changes of a field. It moves the focus only in a program that names it, such as with `onFocus`, `autoFocus`, `tabIndex`, `.focus()` or `document.activeElement`. There it also presses Tab and Shift+Tab, and no other key. A line names each other handler that the component renders, such as `onKeyDown`, and each event listener it adds that no event calls, such as `window.addEventListener("keydown", …)`.

Read the lines before the header on every run. A skipped action means the states behind it were never visited.

A React component starts on a page without cookies. A cookie that it writes stays until the component deletes it, even with a `max-age` that would end earlier.

## The run is only as good as your invariants

TLA-ts checks the functions you export and nothing else. This transfer loses money, because it never credits `to`:

```ts
let balances = { alice: 2, bob: 2 };

export const transfer = (from: "alice" | "bob", to: "alice" | "bob", amount: 1 | 2) => {
  if (balances[from] < amount) return;
  balances[from] -= amount;
};

export const noOverdraft = () => balances.alice >= 0 && balances.bob >= 0;
```

The run passes with 9 distinct states. No balance goes below zero, and that is all `noOverdraft` asks. Add the rule that was missing:

```ts
export const keepsTotal = () => balances.alice + balances.bob === 4;
```

```text
Error: Invariant keepsTotal is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
balances = [alice |-> 2, bob |-> 2]

State 2: <transfer("alice","alice",1) line 875, col 31 to line 875, col 90 of module ProgramCode>
balances = [alice |-> 1, bob |-> 2]
```

The same holds for a separate model. A pass on `bank.tla.ts` covers the model, and it covers `bank.ts` only as far as the model calls it.

Next, read [Finding a race](/docs/finding-a-race) for a worked model from start to finish.
