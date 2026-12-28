declare const element: unique symbol;
declare const mapping: unique symbol;

type StateFunction<State> = (state: State) => unknown;

type Predicate<State> = boolean | ((state: State) => boolean);

type Constants<Module> = { readonly [Name in keyof Module]?: Module[Name] };

export interface Set<out Value> {
  readonly [element]: Value;
}
export type Element<Values> = Values extends Set<infer Value> ? Value : never;
export interface Mapping<in out Key, out Value> {
  readonly [mapping]: (key: Key) => readonly [Key, Value];
}
export type Function<Key, Value> = [Key] extends [string | number]
  ? Mapping<Key, Value> & { readonly [Name in Key]: Value }
  : Mapping<Key, Value>;
export type Exit<Result> =
  | { readonly ok: true; readonly value: Result }
  | { readonly ok: false; readonly error: unknown };
export interface Call<Parameters, Result> {
  readonly args: Parameters;
  readonly exit: Exit<Result>;
}
export type Args<Parameters extends readonly unknown[]> = {
  readonly [Index in keyof Parameters]: Parameters[Index] extends (
    ...args: infer CallbackParameters
  ) => infer Result
    ? readonly Call<CallbackParameters, Result>[]
    : Parameters[Index];
};
export type Action<State> = (pre: State, post: State) => boolean;

/** A call as its contract sees it. `pre` and `post` read the state before and after the call. */
export interface Context<Subject extends Callable> {
  readonly this: unknown extends ThisParameterType<Subject> ? Untyped : ThisParameterType<Subject>;
  readonly args: IsAny<Subject> extends true ? Untyped : Parameters<Subject>;
  readonly exit: Exit<ReturnType<Subject>>;
  readonly pre: <Value>(read: () => Value) => Value;
  readonly post: <Value>(read: () => Value) => Value;
}

/** The head of a loop's turn. `pre` is the state when the function was called, and `post` is the state now. */
export interface LoopContext<Subject extends Callable> extends Omit<Context<Subject>, "exit"> {
  readonly locals: Untyped;
}

type IsAny<Value> = 0 extends 1 & Value ? true : false;

type Callable = (this: Untyped, ...args: Untyped[]) => unknown;

type Untyped = ReturnType<typeof JSON.parse>;

type Listed<Value> = Iterable<Value> | Set<Value>;

/** States what a function does in every call. A proof of its callers uses the contract in place of its code. */
export const contract: <Subject extends Callable, State>(
  subject: Subject,
  spec: (
    context: Context<NoInfer<Subject>> & Args<Parameters<Subject>>,
    pre: State,
    post: State,
    exit: Exit<ReturnType<Subject>>,
  ) => boolean,
) => Subject & Action<State> = /* @__NO_SIDE_EFFECTS__ */ (subject: Untyped) => subject;

/** States what holds each time that the function's next loop is about to test its condition. */
export const loopInvariant: <Subject extends Callable, State, Locals>(
  subject: Subject,
  spec: (
    context: LoopContext<NoInfer<Subject>> & Args<Parameters<Subject>>,
    pre: State,
    post: State,
    locals: Locals,
  ) => boolean,
) => void = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** In a contract, what each call of a callback satisfies. Gives the calls that were made. */
export const assumes: <Callback extends Callable>(
  callback: Callback,
  spec?: (context: Context<NoInfer<Callback>>) => boolean,
) => readonly (Call<Parameters<Callback>, ReturnType<Callback>> & {
  readonly this: unknown;
})[] = /* @__NO_SIDE_EFFECTS__ */ () => [];

/** In a contract, whether each value is the same before and after the call. */
export const unchanged: (
  ...reads: readonly (() => unknown)[]
) => boolean = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** In a contract, whether the call changes nothing but these variables and properties. */
export const modifies: (
  list: () => readonly unknown[],
) => boolean = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** `\A x \in S : P`. Without values, the parameters take every value of their types. */
export const forall: {
  <Tuple extends readonly unknown[]>(predicate: (...values: Tuple) => boolean): boolean;
  <Value>(values: Listed<Value>, predicate: (...values: Value[]) => boolean): boolean;
  <First, Second>(
    first: Listed<First>,
    second: Listed<Second>,
    predicate: (first: First, second: Second) => boolean,
  ): boolean;
  <First, Second, Third>(
    first: Listed<First>,
    second: Listed<Second>,
    third: Listed<Third>,
    predicate: (first: First, second: Second, third: Third) => boolean,
  ): boolean;
} = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** `\E x \in S : P` */
export const exists: typeof forall = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** The values that tla tries for a parameter. A proof ignores them and takes every value of the type. */
export const values: <const Value>(
  ...values: Value[]
) => readonly Value[] = /* @__NO_SIDE_EFFECTS__ */ (...listed) => listed;

/** What holds in every state that the program starts in. */
export const init: (predicate: () => boolean) => void = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** What holds in every state. The check drops what the predicate writes. */
export const invariant: (predicate: () => boolean) => void = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** Limits the states that tla searches, or the steps where the predicate takes the state before. A proof ignores it. */
export const constraint: <State = never>(
  predicate: (subject: State) => boolean,
) => void = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** Two states that give equal values count as one in tla. A proof ignores it. */
export const view: (getView: () => unknown) => void = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** Counts states that differ only by a permutation of the type's members as one in tla. A proof ignores it. */
export const symmetric: <_Members>() => void = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** An action that can go on happening does happen. */
export const fair: (...actions: readonly Callable[]) => void = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** An action that can happen again and again does happen. */
export const strongFair: typeof fair = /* @__NO_SIDE_EFFECTS__ */ () => {};

/** States that the program does what a TLA+ specification allows, with the value of each of its variables. */
export const refines: {
  (path: string, getVariables: () => object): void;
  (path: string, specification: string, getVariables: () => object): void;
} = /* @__NO_SIDE_EFFECTS__ */ () => {};

const equals: {
  <Value>(left: Value, right: NoInfer<Value>): boolean;
  <Value>(left: NoInfer<Value>, right: Value): boolean;
} = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** `DOMAIN f`. An array's domain is its indexes, from 0. */
export const domain: {
  <Key>(mapping: Mapping<Key, unknown>): Set<Key>;
  <Key>(mapping: ReadonlyMap<Key, unknown>): readonly Key[];
  (values: readonly unknown[]): Set<number> & readonly number[];
  <Key extends string>(record: Readonly<Record<Key, unknown>>): Set<Key> & readonly Key[];
} = /* @__NO_SIDE_EFFECTS__ */ (): Untyped => [];

/** `[]P`, or `[][A]_v` for a formula over two states. v is the whole state unless given. */
export const always: {
  <State>(action: (pre: State, post: State) => boolean, subscript?: StateFunction<State>): boolean;
  <State>(formula: Predicate<State>): boolean;
} = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** `<>P`, or `<><<A>>_v` for a formula over two states. v is the whole state unless given. */
export const eventually: typeof always = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** `P ~> Q` */
export const leadsTo: <State>(
  cause: Predicate<State>,
  effect: Predicate<State>,
) => boolean = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** What a contract or a law takes for granted, which a proof prints. */
export const assume: (
  formula: boolean | (() => boolean),
) => boolean = /* @__NO_SIDE_EFFECTS__ */ () => true;

/** `CHOOSE x \in S : P`, or `CHOOSE x : P` without a set. */
export const choose: {
  <Value>(values: Set<Value>, predicate: (value: Value) => boolean): Value;
  <Value>(predicate: (value: Value) => boolean): Value;
} = /* @__PURE__ */ Object.create(null);
export const Nat: Set<number> = /* @__PURE__ */ Object.create(null);
export const Int: Set<number> = /* @__PURE__ */ Object.create(null);
export const Real: Set<number> = /* @__PURE__ */ Object.create(null);
export const BOOLEAN: Set<boolean> = /* @__PURE__ */ Object.create(null);
export const STRING: Set<string> = /* @__PURE__ */ Object.create(null);
/** `a \div b` */
export const div: (left: number, right: number) => number = /* @__PURE__ */ Object.create(null);
/** `a % b`, which is never negative for a positive b. */
export const mod: (left: number, right: number) => number = /* @__PURE__ */ Object.create(null);
/** `a / b` over the reals. */
export const divide: (left: number, right: number) => number = /* @__PURE__ */ Object.create(null);
/** `a..b` */
export const range: (first: number, last: number) => Set<number> =
  /* @__PURE__ */ Object.create(null);
/** `{a, b, c}` */
export const Set: <const Value>(...elements: Value[]) => Set<Value> =
  /* @__PURE__ */ Object.create(null);
/** `[a: S, b: T]` */
export const Record: <const Fields extends Readonly<Record<string, Set<unknown>>>>(
  fields: Fields,
) => Set<{ readonly [Name in keyof Fields]: Element<Fields[Name]> }> =
  /* @__PURE__ */ Object.create(null);
/** `S \X T` */
export const Tuple: <const Sets extends readonly Set<unknown>[]>(
  ...sets: Sets
) => Set<{ readonly [Index in keyof Sets]: Element<Sets[Index]> }> =
  /* @__PURE__ */ Object.create(null);
/** `Seq(S)` */
export const Seq: <Value>(values: Set<Value>) => Set<readonly Value[]> =
  /* @__PURE__ */ Object.create(null);
const functions: <Key, Value>(domain: Set<Key>, range: Set<Value>) => Set<Function<Key, Value>> =
  /* @__PURE__ */ Object.create(null);
export const SUBSET: <Value>(values: Set<Value>) => Set<Set<Value>> =
  /* @__PURE__ */ Object.create(null);
export const UNION: <Value>(sets: Set<Set<Value>>) => Set<Value> =
  /* @__PURE__ */ Object.create(null);
/** `x \in S` */
export const isIn: {
  <Value>(value: Value, values: Set<NoInfer<Value>>): boolean;
  <Value>(value: NoInfer<Value>, values: Set<Value>): boolean;
} = /* @__PURE__ */ Object.create(null);
/** `S \subseteq T` */
export const isSubset: <Value>(left: Set<NoInfer<Value>>, right: Set<Value>) => boolean =
  /* @__PURE__ */ Object.create(null);
/** `S \cup T` */
export const union: <Left, Right>(left: Set<Left>, right: Set<Right>) => Set<Left | Right> =
  /* @__PURE__ */ Object.create(null);
/** `S \cap T` */
export const intersection: <Value>(left: Set<Value>, right: Set<Value>) => Set<Value> =
  /* @__PURE__ */ Object.create(null);
/** `S \ T` */
export const difference: <Value>(left: Set<Value>, right: Set<NoInfer<Value>>) => Set<Value> =
  /* @__PURE__ */ Object.create(null);
/** `{x \in S : P}` */
export const filter: <Value>(
  values: Set<Value>,
  predicate: (value: Value) => boolean,
) => Set<Value> = /* @__PURE__ */ Object.create(null);
/** `{e : x \in S}` */
export const map: <Value, const Result>(
  values: Set<Value>,
  getResult: (value: Value) => Result,
) => Set<Result> = /* @__PURE__ */ Object.create(null);
export const Cardinality: (values: Set<unknown>) => number = /* @__PURE__ */ Object.create(null);
export const IsFiniteSet: (values: Set<unknown>) => boolean = /* @__PURE__ */ Object.create(null);
/** `[x \in S |-> e]` */
export const mapsTo: <Key, Value>(
  domain: Set<Key>,
  getValue: (key: Key) => Value,
) => Function<Key, Value> = /* @__PURE__ */ Object.create(null);
/** `f[x]`, for a key that isn't a string or a number. */
export const apply: <Key, Value>(mapping: Mapping<Key, Value>, key: NoInfer<Key>) => Value =
  /* @__PURE__ */ Object.create(null);
/** `[f EXCEPT ![x] = e]`, which leaves f as it is when x isn't in its domain. */
export const except: {
  <Key, Value>(
    mapping: Mapping<Key, Value>,
    key: NoInfer<Key>,
    value: NoInfer<Value>,
  ): Function<Key, Value>;
  <Value>(values: readonly Value[], index: number, value: NoInfer<Value>): readonly Value[];
} = /* @__PURE__ */ Object.create(null);
/** `SubSeq(s, m, n)`, which counts from 1. */
export const SubSeq: <Value>(
  values: readonly Value[],
  first: number,
  last: number,
) => readonly Value[] = /* @__PURE__ */ Object.create(null);
/** `ENABLED A`: some next state satisfies the formula. */
export const enabled: <State>(formula: (post: State) => boolean) => boolean =
  /* @__PURE__ */ Object.create(null);
const weaklyFair: <State>(action: Action<State>, subscript?: StateFunction<State>) => boolean =
  /* @__PURE__ */ Object.create(null);
const stronglyFair: <State>(action: Action<State>, subscript?: StateFunction<State>) => boolean =
  /* @__PURE__ */ Object.create(null);
/** `F -+-> G` */
export const whilePlus: (assumption: boolean, guarantee: boolean) => boolean =
  /* @__PURE__ */ Object.create(null);
/** `A \cdot B` */
export const cdot: <State>(first: Action<State>, second: Action<NoInfer<State>>) => Action<State> =
  /* @__PURE__ */ Object.create(null);
const hiddenExists: <Hidden>(formula: (hidden: Hidden) => boolean) => boolean =
  /* @__PURE__ */ Object.create(null);
const hiddenForall: <Hidden>(formula: (hidden: Hidden) => boolean) => boolean =
  /* @__PURE__ */ Object.create(null);
/** `INSTANCE M WITH N <- e`, for M's constants. Pass M's formulas a state to replace its variables. */
export const INSTANCE: <Module>(module: Module, constants: Constants<Module>) => Module =
  /* @__PURE__ */ Object.create(null);
/** `THEOREM F` */
export const theorem: <State>(formula: Predicate<State>) => boolean =
  /* @__PURE__ */ Object.create(null);
/** `P:: F` */
export const label: (name: string, formula: boolean) => boolean =
  /* @__PURE__ */ Object.create(null);

export {
  equals as eq,
  functions as Fn,
  hiddenExists as EE,
  hiddenForall as AA,
  stronglyFair as SF,
  weaklyFair as WF,
};
