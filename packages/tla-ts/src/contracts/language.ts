declare const element: unique symbol;
declare const mapping: unique symbol;

type StateFunction<State> = (state: State) => unknown;

type Predicate<State> = boolean | ((state: State) => boolean);

type Constants<Module> = { readonly [Name in keyof Module]?: Module[Name] };

/** Each operator is one TLA+ operator, except contract and loopInvariant, which attach a formula to code. */
export interface Language {
  /** `f` satisfies the formula in every call: args and exit come from its signature, and pre and post are the state before and after. */
  readonly contract: <Parameters extends readonly unknown[], Result, State>(
    subject: (...args: Parameters) => Result,
    formula: (
      args: TLA.Args<Parameters>,
      pre: State,
      post: State,
      exit: TLA.Exit<Result>,
    ) => boolean,
  ) => TLA.Action<State>;
  /** Adds to the invariant that tla-ts infers for the function's next loop. post is the state at the head of the loop. */
  readonly loopInvariant: <Parameters extends readonly unknown[], State, Locals>(
    subject: (...args: Parameters) => unknown,
    formula: (args: TLA.Args<Parameters>, pre: State, post: State, locals: Locals) => boolean,
  ) => void;

  /** `\A x, y \in S : P`, or `\A x : P` without a set. */
  readonly forall: {
    <Value>(values: TLA.Set<Value>, predicate: (...values: Value[]) => boolean): boolean;
    <Value>(predicate: (value: Value) => boolean): boolean;
  };
  /** `\E x, y \in S : P`, or `\E x : P` without a set. */
  readonly exists: {
    <Value>(values: TLA.Set<Value>, predicate: (...values: Value[]) => boolean): boolean;
    <Value>(predicate: (value: Value) => boolean): boolean;
  };
  /** `CHOOSE x \in S : P`, or `CHOOSE x : P` without a set. */
  readonly choose: {
    <Value>(values: TLA.Set<Value>, predicate: (value: Value) => boolean): Value;
    <Value>(predicate: (value: Value) => boolean): Value;
  };
  /** `a = b`, which compares objects, arrays, sets and functions by value. */
  readonly eq: {
    <Value>(left: Value, right: NoInfer<Value>): boolean;
    <Value>(left: NoInfer<Value>, right: Value): boolean;
  };

  readonly Nat: TLA.Set<number>;
  readonly Int: TLA.Set<number>;
  readonly Real: TLA.Set<number>;
  readonly BOOLEAN: TLA.Set<boolean>;
  readonly STRING: TLA.Set<string>;
  /** `a \div b` */
  readonly div: (left: number, right: number) => number;
  /** `a % b`, which is never negative for a positive b. */
  readonly mod: (left: number, right: number) => number;
  /** `a / b` over the reals. */
  readonly divide: (left: number, right: number) => number;
  /** `a..b` */
  readonly range: (first: number, last: number) => TLA.Set<number>;

  /** `{a, b, c}` */
  readonly Set: <const Value>(...elements: Value[]) => TLA.Set<Value>;
  /** `[a: S, b: T]` */
  readonly Record: <const Fields extends Readonly<Record<string, TLA.Set<unknown>>>>(
    fields: Fields,
  ) => TLA.Set<{ readonly [Name in keyof Fields]: TLA.Element<Fields[Name]> }>;
  /** `S \X T` */
  readonly Tuple: <const Sets extends readonly TLA.Set<unknown>[]>(
    ...sets: Sets
  ) => TLA.Set<{ readonly [Index in keyof Sets]: TLA.Element<Sets[Index]> }>;
  /** `Seq(S)` */
  readonly Seq: <Value>(values: TLA.Set<Value>) => TLA.Set<readonly Value[]>;
  /** `[S -> T]` */
  readonly Fn: <Key, Value>(
    domain: TLA.Set<Key>,
    range: TLA.Set<Value>,
  ) => TLA.Set<TLA.Fn<Key, Value>>;
  readonly SUBSET: <Value>(values: TLA.Set<Value>) => TLA.Set<TLA.Set<Value>>;
  readonly UNION: <Value>(sets: TLA.Set<TLA.Set<Value>>) => TLA.Set<Value>;
  /** `x \in S` */
  readonly isIn: {
    <Value>(value: Value, values: TLA.Set<NoInfer<Value>>): boolean;
    <Value>(value: NoInfer<Value>, values: TLA.Set<Value>): boolean;
  };
  /** `S \subseteq T` */
  readonly isSubset: <Value>(left: TLA.Set<NoInfer<Value>>, right: TLA.Set<Value>) => boolean;
  /** `S \cup T` */
  readonly union: <Left, Right>(
    left: TLA.Set<Left>,
    right: TLA.Set<Right>,
  ) => TLA.Set<Left | Right>;
  /** `S \cap T` */
  readonly intersection: <Value>(left: TLA.Set<Value>, right: TLA.Set<Value>) => TLA.Set<Value>;
  /** `S \ T` */
  readonly difference: <Value>(
    left: TLA.Set<Value>,
    right: TLA.Set<NoInfer<Value>>,
  ) => TLA.Set<Value>;
  /** `{x \in S : P}` */
  readonly filter: <Value>(
    values: TLA.Set<Value>,
    predicate: (value: Value) => boolean,
  ) => TLA.Set<Value>;
  /** `{e : x \in S}` */
  readonly map: <Value, const Result>(
    values: TLA.Set<Value>,
    getResult: (value: Value) => Result,
  ) => TLA.Set<Result>;
  readonly Cardinality: (values: TLA.Set<unknown>) => number;
  readonly IsFiniteSet: (values: TLA.Set<unknown>) => boolean;

  /** `[x \in S |-> e]` */
  readonly mapsTo: <Key, Value>(
    domain: TLA.Set<Key>,
    getValue: (key: Key) => Value,
  ) => TLA.Fn<Key, Value>;
  /** `f[x]`, for a key that isn't a string or a number. */
  readonly apply: <Key, Value>(fn: TLA.Mapping<Key, Value>, key: NoInfer<Key>) => Value;
  /** `[f EXCEPT ![x] = e]`, which leaves f as it is when x isn't in its domain. */
  readonly except: {
    <Key, Value>(
      fn: TLA.Mapping<Key, Value>,
      key: NoInfer<Key>,
      value: NoInfer<Value>,
    ): TLA.Fn<Key, Value>;
    <Value>(values: readonly Value[], index: number, value: NoInfer<Value>): readonly Value[];
  };
  /** `SubSeq(s, m, n)`, which counts from 1. */
  readonly SubSeq: <Value>(
    values: readonly Value[],
    first: number,
    last: number,
  ) => readonly Value[];
  /** `DOMAIN f`. An array's domain is its indexes, from 0. */
  readonly domain: {
    <Key>(fn: TLA.Mapping<Key, unknown>): TLA.Set<Key>;
    (values: readonly unknown[]): TLA.Set<number>;
    <Key extends string>(record: Readonly<Record<Key, unknown>>): TLA.Set<Key>;
  };

  /** `ENABLED A`: some next state satisfies the formula. */
  readonly enabled: <State>(formula: (post: State) => boolean) => boolean;
  /** `[]P`, or `[][A]_v` for a formula over two states. v is the whole state unless given. */
  readonly always: {
    <State>(
      action: (pre: State, post: State) => boolean,
      subscript?: StateFunction<State>,
    ): boolean;
    <State>(formula: Predicate<State>): boolean;
  };
  /** `<>P`, or `<><<A>>_v` for a formula over two states. v is the whole state unless given. */
  readonly eventually: {
    <State>(
      action: (pre: State, post: State) => boolean,
      subscript?: StateFunction<State>,
    ): boolean;
    <State>(formula: Predicate<State>): boolean;
  };
  /** `P ~> Q` */
  readonly leadsTo: <State>(cause: Predicate<State>, effect: Predicate<State>) => boolean;
  /** `WF_v(A)`. v is the whole state unless given. */
  readonly WF: <State>(action: TLA.Action<State>, subscript?: StateFunction<State>) => boolean;
  /** `SF_v(A)`. v is the whole state unless given. */
  readonly SF: <State>(action: TLA.Action<State>, subscript?: StateFunction<State>) => boolean;
  /** `F -+-> G` */
  readonly whilePlus: (assumption: boolean, guarantee: boolean) => boolean;
  /** `A \cdot B` */
  readonly cdot: <State>(
    first: TLA.Action<State>,
    second: TLA.Action<NoInfer<State>>,
  ) => TLA.Action<State>;
  /** `\EE x : F` */
  readonly EE: <Hidden>(formula: (hidden: Hidden) => boolean) => boolean;
  /** `\AA x : F` */
  readonly AA: <Hidden>(formula: (hidden: Hidden) => boolean) => boolean;

  /** `INSTANCE M WITH N <- e`, for M's constants. Pass M's formulas a state to replace its variables. */
  readonly INSTANCE: <Module>(module: Module, constants: Constants<Module>) => Module;
  /** `ASSUME F` */
  readonly assume: (formula: boolean) => boolean;
  /** `THEOREM F` */
  readonly theorem: <State>(formula: Predicate<State>) => boolean;
  /** `P:: F` */
  readonly label: (name: string, formula: boolean) => boolean;
}

export declare namespace TLA {
  /** A TLA+ set. It is a value: two sets with the same elements are equal. */
  interface Set<out Value> {
    readonly [element]: Value;
  }
  type Element<Values> = Values extends Set<infer Value> ? Value : never;
  interface Mapping<in out Key, out Value> {
    readonly [mapping]: (key: Key) => readonly [Key, Value];
  }
  /** A TLA+ function. `f[x]` applies it to a string or a number. */
  type Fn<Key, Value> = [Key] extends [string | number]
    ? Mapping<Key, Value> & { readonly [Name in Key]: Value }
    : Mapping<Key, Value>;
  type Exit<Result> =
    | { readonly ok: true; readonly value: Result }
    | { readonly ok: false; readonly error: unknown };
  /** One call that a function made to its callback. */
  interface Call<Parameters, Result> {
    readonly args: Parameters;
    readonly exit: Exit<Result>;
  }
  /** A callback's argument is the sequence of the calls made to it. */
  type Args<Parameters extends readonly unknown[]> = {
    readonly [Index in keyof Parameters]: Parameters[Index] extends (
      ...args: infer CallbackParameters
    ) => infer Result
      ? readonly Call<CallbackParameters, Result>[]
      : Parameters[Index];
  };
  type Action<State> = (pre: State, post: State) => boolean;
}

/** The TLA+ operators that TypeScript has no syntax for. The object is empty: tla-ts translates a formula to TLA+ and never runs it. */
export const TLA: Language = Object.create(null);
