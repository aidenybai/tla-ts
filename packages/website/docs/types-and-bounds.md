# Types and bounds

This page lists the values TLA-ts tries for each TypeScript type and shows how to print them for your file. It also shows how to narrow a type with a union of literals.

## The values each type gets

TLA-ts needs a finite list of values for every action parameter and every `let` without a value. It takes the list from the type:

| Type                | Values                                                                 | Count                               |
| ------------------- | ---------------------------------------------------------------------- | ----------------------------------- |
| A union of literals | Each literal                                                           | One per literal                     |
| `boolean`           | `true` and `false`                                                     | 2                                   |
| `number`            | The integers from -3 to 3                                              | 7                                   |
| `string`            | `""`, `"a"` and `"b"`                                                  | 3                                   |
| `T[]`               | Every array of `T` values up to 3 long                                 | 15 for `boolean[]`                  |
| An object           | Every combination of its fields' values                                | The product of the fields' counts   |
| A tuple             | Every combination of its elements' values                              | The product of the elements' counts |
| `Set<T>`            | Every set of `T` values                                                | 4 for `Set<boolean>`                |
| `Map<K, V>`         | Every map from some of the `K` values to `V` values                    | 27 for `Map<string, boolean>`       |
| `Record<string, V>` | Every object with some of the keys `""`, `"a"` and `"b"`               | 27 for `Record<string, boolean>`    |
| `bigint`            | The integers from `-3n` to `3n`                                        | 7                                   |
| `Date`              | An invalid date, the earliest and latest dates, and three between them | 6                                   |

A bound is the limit TLA-ts puts on a type that has no end, such as -3 to 3 for `number`. A union with `null` or `undefined` adds that value to the list.

## Print the values for your file

Pass `-frame` to print the TLA+ frame of the model before the check. The `Next` definition shows the set each parameter ranges over.

```ts
let seen = 0;

export const takeLiterals = (value: "red" | "green") => {
  seen = 1;
};

export const takeBoolean = (value: boolean) => {
  seen = 2;
};

export const takeNumber = (value: number) => {
  seen = 3;
};

export const takeString = (value: string) => {
  seen = 4;
};

export const takeArray = (value: boolean[]) => {
  seen = 5;
};

export const takeObject = (value: { on: boolean; level: 1 | 2 }) => {
  seen = 6;
};

export const takeTuple = (value: [boolean, 1 | 2]) => {
  seen = 7;
};
```

```shell
npx tla -frame domains.ts
```

The output starts with the frame:

```text
---- MODULE Frame ----
VARIABLES seen
vars == <<seen>>
Init == TRUE
Next ==
  \/ \E value \in ({"red", "green"}) : takeLiterals(value)
  \/ \E value_1 \in BOOLEAN : takeBoolean(value_1)
  \/ \E value_2 \in -3..3 : takeNumber(value_2)
  \/ \E value_3 \in {"", "a", "b"} : takeString(value_3)
  \/ \E value_4 \in UNION {[1..length_3 -> (BOOLEAN)] : length_3 \in 0..3} : takeArray(value_4)
  \/ \E value_5 \in [on : (BOOLEAN), level : (({1, 2}))] : takeObject(value_5)
  \/ \E value_6 \in (BOOLEAN) \X (({1, 2})) : takeTuple(value_6)
Spec ==
  /\ Init
  /\ [][Next]_vars
====
SPECIFICATION Spec
```

Each line of `Next` is one action. `-3..3` is the range for `number`. The `0..3` on the `takeArray` line is the range of array lengths.

## A wide type finds cases you didn't plan for

Take the bank transfer from [State and actions](/docs/state-and-actions) and widen `amount` from `1 | 2` to `number`:

```ts
let balances = { alice: 2, bob: 2 };

export const transfer = (from: "alice" | "bob", to: "alice" | "bob", amount: number) => {
  if (balances[from] < amount) return;
  balances[from] -= amount;
  balances[to] += amount;
};

export const noOverdraft = () => balances.alice >= 0 && balances.bob >= 0;
```

The run now fails in one step:

```text
Error: Invariant noOverdraft is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
balances = [alice |-> 2, bob |-> 2]

State 2: <transfer("bob","alice",-3) line 862, col 31 to line 862, col 90 of module ProgramCode>
balances = [alice |-> -1, bob |-> 5]
```

A transfer of -3 from bob takes 3 from alice. The guard doesn't stop it, because 2 is not less than -3. The type `1 | 2` hid this case.

## Narrow a type with a union of literals

You have two fixes, and they say different things.

If a caller can pass any number, keep `number` and fix the guard:

```ts
if (amount <= 0 || balances[from] < amount) return;
```

This run passes with 5 distinct states.

If the caller can only pass 1 or 2, say so in the type with `amount: 1 | 2`. A union of literals also reaches values outside the bounds. A parameter of type `0 | 5 | 100` takes 5 and 100, which a `number` parameter never does.

## Types TLA-ts can't list

TLA-ts skips an exported function when it can't list the values of a parameter. It prints the reason and checks the rest of the file:

```ts
let seen = 0;

export const takeMixed = (value: "red" | 7) => {
  seen = 1;
};

export const takeUntyped = (value) => {
  seen = 2;
};

export const takeNullable = (value: 1 | 2 | null) => {
  seen = 3;
};
```

```text
tla-ts calls no takeMixed: its parameter value is a union of string and number, whose values TLC can't compare
tla-ts calls no takeUntyped: its parameter value is any, as an untyped parameter is, whose values tla-ts can't list
```

The run ends with a count of what it covered:

```text
tla-ts checks 1 of the 3 functions that mixed.ts exports: the lines above say why it calls none of the others
```

The command still exits with status 0, so read these lines. Give each parameter a type from the table above.

TLA-ts also skips a function whose parameters make more than 1,000,000 argument lists. Three `number[]` parameters make 64,000,000.

## Narrower bounds

Some parameters make TLA-ts narrow the bounds instead of skipping the function. The run prints a note when it does. A passing run then covers only the narrower values:

- A parameter of a function type becomes a table from its first argument to its result. The note says `callbacks as tables of their first argument`. For an argument that the table doesn't list, the function returns the result of one listed argument. A type predicate, such as `(value: number) => value is 0 | 1`, tests every argument against its type instead.
- A function with a callback, a method, a type parameter or a class instance among its parameters gets at most 10,000 argument lists. Past that, TLA-ts tries arrays up to 2 long with numbers from -1 to 1, then arrays up to 1 long with the numbers 0 and 1. The constructor of an exported class follows the same rule.
- An object type with more than 1,000,000 values gets the numbers from -1 to 1 in its fields.

This function sets `hit` only for an array of 3 numbers:

```ts
let hit = false;

export const run = (pred: (x: number) => boolean, xs: number[]) => {
  if (xs.length === 3 && xs[2] === 3 && pred(0)) hit = true;
};

export const neverHit = () => !hit;
```

TLA-ts narrows `xs` to arrays up to 2 long:

```text
tla-ts calls run with callbacks as tables of their first argument; arrays up to length 2
```

The run passes and exits with status 0, though `run(() => true, [0, 0, 3])` sets `hit`.

## Changing the bounds

The CLI has no flag that changes the range of `number`, the three strings or the array length. To reach other values, write them as a union of literals.

## A result outside its declared type

TLA-ts also compares what a function returns with its declared return type. A mismatch prints a note and doesn't fail the run:

```text
"stale returns undefined, outside its declared return type string"
```

The comparison covers every level of a type that refers to itself, such as a linked list. Where a generic type refers to itself with an argument that can keep growing, as `Nest<Item[]>` inside `Nest<Item>` does, it stops 8 levels down. It stops earlier where such a type grows in many places. A note names each such type and its number of levels.

A run without `-checkTypes` makes this comparison only for a function that uses no state and isn't a class method. It checks what a promise settles to only where the function is `async`. A note names the functions that it doesn't compare in full:

```text
tla-ts checks the declared return type of these functions only with -checkTypes: add, Store.read
```

Where the return type names a type parameter, TLA-ts checks it for the type that it uses for that parameter. That is the parameter's constraint, or `number` for a parameter without one. The message says so:

```text
"cast returns an object, outside its declared return type T for T = number"
```

TLA-ts resolves a mapped type such as `Partial<T>` for the same type. As in TypeScript, `Partial<T>` is `number` where `T` is `number`. With `-checkTypes`, a function can be called with any type for `T`. That check allows a value where TLA-ts can't resolve the mapped type for every `T`.

Where the parameter has no constraint and no value of that type is passed in, any returned value is allowed. A run with `-checkTypes` fails on such a mismatch, but only in an exported function that uses no state and isn't a class method.

The note leaves out a function that returns `void` or `Promise<void>`, though it can still return a wrong value through `any`. `-checkTypes` checks it.

For a function that returns a promise, `-checkTypes` checks the value that the promise settles to, whether or not the function is `async`. It doesn't check what a promise settles to in these places:

- inside another value that a function returns, such as `{ value: Promise<number> }`
- in a thenable that may not be a `Promise`, such as a `PromiseLike<number>`
- in an argument
- in a cast through `any` or `unknown`

A note names the functions in the first two cases.

TLA-ts makes none of these checks in a TypeScript project that turns `strictNullChecks` off, because every type there also allows `null` and `undefined`. `-checkTypes` prints a note there.

Next, read [Limits](/docs/limits) to see what the bounds mean for a passing run.
