export type Formula = boolean;

declare const temporal: unique symbol;

export interface Temporal {
  readonly [temporal]: true;
}

declare const members: unique symbol;

export interface Domain<Value> {
  readonly [members]: Value;
}

declare const loop: unique symbol;

export interface LoopContract {
  readonly [loop]: true;
}

/** A primitive widens, since TypeScript narrows the variable that a guard such as `status === "queued"` read. */
export type NextValue<Value> = Value extends string
  ? string
  : Value extends number
    ? number
    : Value extends boolean
      ? boolean
      : Value;

export interface CallOutcomes<Result> {
  returns: (result: Result) => Formula;
  throws: (error: unknown) => Formula;
}

type AnyFunction = (...args: never) => unknown;

type FunctionName<Module> = {
  [Name in keyof Module]: Module[Name] extends AnyFunction ? Name : never;
}[keyof Module];

export type Contracts<Module> = {
  [Name in FunctionName<Module>]?: Module[Name] extends (...args: infer Parameters) => unknown
    ? (...args: Parameters) => Formula
    : never;
};

type LoopContracts<Module> = {
  [Name in FunctionName<Module>]?: readonly ((...args: never) => LoopContract)[];
};

export interface ModuleContract<Module> {
  init?: () => Formula;
  actions: Contracts<Module>;
  invariants?: readonly (() => Formula)[];
  /** Each loop's invariant, in the order of the function's loops. Its parameters name the function's locals. */
  loops?: LoopContracts<Module>;
  /** wf: something keeps calling the function while its step can change the state. sf: also where that comes and goes. */
  fairness?: readonly Temporal[];
  liveness?: readonly (() => Temporal)[];
}

/** The value after the step: `next(count)` is `count'`. */
export declare const next: <Value>(value: Value) => NextValue<Value>;
export declare const unchanged: (...values: readonly unknown[]) => Formula;

export declare const Int: Domain<number>;
export declare const Nat: Domain<number>;
/** The keys of a record, or the indexes of an array. */
export declare const domain: {
  (values: readonly unknown[]): Domain<number>;
  <Key extends string>(record: Readonly<Record<Key, unknown>>): Domain<Key>;
};
export declare const forall: <Value>(
  values: Domain<Value>,
  predicate: (value: Value) => Formula,
) => Formula;
export declare const exists: <Value>(
  values: Domain<Value>,
  predicate: (value: Value) => Formula,
) => Formula;
export declare const choose: <Value>(
  values: Domain<Value>,
  predicate: (value: Value) => Formula,
) => Value;
export declare const implies: (premise: Formula, conclusion: Formula) => Formula;
export declare const iff: (left: Formula, right: Formula) => Formula;

/** What each caller must establish first. */
export declare const requires: (condition: Formula) => Formula;
export declare const returns: {
  (): Formula;
  <Result>(result: (value: Result) => Formula): Formula;
  (result: unknown): Formula;
};
/** The function throws an instance of this class, or the error that a callback threw. */
export declare const throws: (error: unknown) => Formula;
/** The function calls its callback exactly once, with these arguments. */
export declare const calls: <Parameters extends readonly unknown[], Result>(
  callback: (...args: Parameters) => Result,
  args: Parameters,
  outcomes: CallOutcomes<Result>,
) => Formula;

/** State that only the specification has. */
export declare const ghost: <Value>(initial: Value) => NextValue<Value>;

/** `next(count)` is the value at the head of the loop, and `count` the value when the function started. */
export declare const loopInvariant: (invariant: Formula, decreases: number) => LoopContract;

export declare const always: (formula: Formula) => Temporal;
export declare const eventually: (formula: Formula) => Temporal;
export declare const leadsTo: (cause: Formula, effect: Formula) => Temporal;
declare const weakFairness: (action: () => Formula) => Temporal;
declare const strongFairness: (action: () => Formula) => Temporal;

export { strongFairness as sf, weakFairness as wf };

export declare const prove: <Module>(module: Module, contract: ModuleContract<Module>) => void;
