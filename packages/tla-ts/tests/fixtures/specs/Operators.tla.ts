import { TLA } from "tla";

export interface State {
  readonly count: number;
  readonly queue: readonly number[];
}

export declare const Workers: TLA.Set<string>;
export declare const Weight: (worker: string) => number;

export const One = (_worker: string) => 1;

export const Colors = TLA.Set("red", "green");
export const Nested = { inner: { x: 1, y: 2 }, list: [1, 2] };
export const Square = TLA.mapsTo(TLA.range(1, 3), (value) => value * value);
export const Factorial: TLA.Function<number, number> = TLA.mapsTo(TLA.Nat, (value) =>
  value === 0 ? 1 : value * Factorial[value - 1],
);
export const Sum = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values[0] + Sum(values.slice(1));
export const Twice = (apply: (value: number) => number, value: number) => apply(apply(value));

export const Logic = TLA.assume(
  TLA.forall(TLA.BOOLEAN, (left, right) => (!left || right) === (left ? right : true)) &&
    TLA.forall(TLA.BOOLEAN, (left, right) => !(left && right) === (!left || right === false)) &&
    TLA.exists(TLA.range(1, 9), (value) => value === 3) &&
    TLA.choose(TLA.range(1, 9), (value) => value * value === 49) === 7,
);

export const Numbers = TLA.assume(
  TLA.forall(
    TLA.range(1, 3),
    (value) => value * 3 - value + 1 > value && 2 ** value >= 2 && -value < 0,
  ) &&
    TLA.div(-7, 2) === -4 &&
    TLA.mod(-7, 2) === 1 &&
    TLA.isIn(5, TLA.Nat) &&
    TLA.isIn(-5, TLA.Int),
);

export const Sets = TLA.assume(
  TLA.eq(TLA.union(TLA.Set(1), TLA.Set(2)), TLA.range(1, 2)) &&
    TLA.eq(TLA.intersection(TLA.range(1, 3), TLA.range(2, 5)), TLA.range(2, 3)) &&
    TLA.eq(TLA.difference(TLA.range(1, 3), TLA.Set(2)), TLA.Set(1, 3)) &&
    TLA.isSubset(TLA.Set("red"), Colors) &&
    TLA.eq(
      TLA.filter(TLA.range(1, 6), (value) => TLA.mod(value, 3) === 0),
      TLA.Set(3, 6),
    ) &&
    TLA.eq(
      TLA.map(TLA.range(1, 3), (value) => value * 2),
      TLA.Set(2, 4, 6),
    ) &&
    TLA.eq(TLA.UNION(TLA.SUBSET(TLA.range(1, 3))), TLA.range(1, 3)) &&
    TLA.Cardinality(TLA.SUBSET(TLA.range(1, 3))) === 8 &&
    TLA.IsFiniteSet(TLA.range(1, 3)),
);

export const Functions = TLA.assume(
  Square[3] === 9 &&
    TLA.apply(Square, 2) === 4 &&
    Factorial[5] === 120 &&
    TLA.eq(TLA.domain(Square), TLA.range(1, 3)) &&
    TLA.except(Square, 2, 0)[2] === 0 &&
    TLA.isIn(Square, TLA.Fn(TLA.range(1, 3), TLA.Nat)) &&
    TLA.Cardinality(TLA.Fn(Colors, TLA.BOOLEAN)) === 4,
);

export const Records = TLA.assume(
  TLA.eq({ ...Nested.inner, x: 3 }, { x: 3, y: 2 }) &&
    { x: 1, y: 2 }.y === 2 &&
    TLA.isIn({ x: 1, y: "red" }, TLA.Record({ x: TLA.Nat, y: TLA.STRING })) &&
    TLA.eq(TLA.domain({ x: 1, y: 2 }), TLA.Set("x", "y")),
);

export const Sequences = TLA.assume(
  [4, 5, 6][1] === 5 &&
    [4, 5, 6].length === 3 &&
    TLA.eq([4, 5, 6].slice(1), [5, 6]) &&
    TLA.eq([...Nested.list, ...Nested.list, 7], [1, 2, 1, 2, 7]) &&
    TLA.eq(
      [4, 5, 6].map((value) => value + 1),
      [5, 6, 7],
    ) &&
    TLA.eq(
      [4, 5, 6].filter((value) => value !== 5),
      [4, 6],
    ) &&
    [4, 5, 6].every((value, index) => value === index + 4) &&
    [4, 5, 6].some((value) => value > 5) &&
    [4, 5, 6].includes(6) &&
    TLA.eq(TLA.SubSeq([4, 5, 6], 1, 2), [4, 5]) &&
    TLA.eq(TLA.except([4, 5, 6], 0, 9), [9, 5, 6]) &&
    TLA.eq(TLA.domain([4, 5, 6]), TLA.range(0, 2)) &&
    TLA.isIn([4, 5], TLA.Seq(TLA.Nat)) &&
    TLA.isIn([1, "red"] as const, TLA.Tuple(TLA.Nat, Colors)),
);

export const Definitions = TLA.assume(
  Sum([1, 2, 3]) === 6 &&
    Twice((value) => value + 2, 1) === 5 &&
    TLA.forall(Workers, (worker) => Weight(worker) === 1),
);

export const Table = TLA.mapsTo(TLA.Tuple(TLA.range(1, 2), TLA.range(1, 2)), ([row, column]) =>
  row > column ? "above" : row === column ? "on" : "below",
);

export const Forms = TLA.assume(
  TLA.apply(Table, [2, 1]) === "above" &&
    TLA.apply(Table, [1, 1]) !== "below" &&
    TLA.eq(
      { ...Nested, inner: { ...Nested.inner, x: Nested.inner.x + 1 } },
      { inner: { x: 2, y: 2 }, list: [1, 2] },
    ) &&
    !TLA.eq(Nested.inner, { x: 2, y: 2 }) &&
    !TLA.isIn(4, TLA.range(1, 3)) &&
    0b101 === 5 &&
    0o17 === 15 &&
    0xff === 255 &&
    TLA.choose(TLA.range(1, 3), (value) => (value > 1 && value === 2) || value === 2) === 2,
);

export const Doubles = TLA.assume(
  TLA.forall(TLA.range(1, 3), (value) => {
    const double = (inner: number) => inner * 2;
    const [first, second] = [double(value), value];
    return first === second + second;
  }),
);

export const TypeOK = (state: State) =>
  TLA.isIn(state.count, TLA.Nat) && TLA.isIn(state.queue, TLA.Seq(TLA.Nat));

export const Init = (state: State) => state.count === 0 && TLA.eq(state.queue, []);

export const Push = (pre: State, post: State) => {
  const next = pre.count + 1;
  return pre.count < 2 && TLA.eq(post, { ...pre, count: next, queue: [...pre.queue, next] });
};

export const Pop = (pre: State, post: State) =>
  pre.queue.length > 0 && TLA.eq(post.queue, pre.queue.slice(1)) && post.count === pre.count;

export const Next = (pre: State, post: State) => Push(pre, post) || Pop(pre, post);

export const Spec = (state: State) =>
  Init(state) && TLA.always(Next) && TLA.WF(Push) && TLA.SF(Pop, (inner: State) => inner.queue);

export const CanPop = (state: State) =>
  TLA.enabled((post: State) => Pop(state, post)) === state.queue.length > 0;

export const Rises = () => TLA.always((pre: State, post: State) => post.count >= pre.count);

export const Total = (state: State) => state.count + state.queue.length;
export const Bounded = () =>
  TLA.always((pre: State, post: State) => Total(post) <= Total(pre) + 2, Total);
export const Pauses = () => !TLA.always(TLA.eventually(Pop, (state: State) => state.queue));
export const PushOrStay = (pre: State, post: State) =>
  Push(pre, post) || (Pop(pre, post) && post.count !== pre.count) || post.count === pre.count;
export const Pushes = () => TLA.always(PushOrStay);

export const Drains = () =>
  TLA.leadsTo(
    (state: State) => state.queue.length > 0,
    (state: State) => state.queue.length === 0,
  );

export const Settles = () =>
  TLA.eventually(TLA.always((state: State) => state.count === 2 && state.queue.length === 0));
