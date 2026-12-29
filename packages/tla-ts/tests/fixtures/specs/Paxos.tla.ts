import { TLA } from "tla";
import { Value } from "./Consensus.tla";
import * as V from "./Voting.tla";
import { Acceptor, Quorum } from "./Voting.tla";

type Message =
  | { type: "1a"; bal: number }
  | { type: "1b"; acc: string; bal: number; mbal: number; mval: string }
  | { type: "2a"; bal: number; val: string }
  | { type: "2b"; acc: string; bal: number; val: string };

interface State {
  maxBal: TLA.Function<string, number>;
  maxVBal: TLA.Function<string, number>;
  maxVal: TLA.Function<string, string>;
  msgs: TLA.Set<Message>;
}

TLA.assume(
  TLA.forall(Quorum, (Q) => TLA.isSubset(Q, Acceptor)) &&
    TLA.forall(Quorum, (Q1, Q2) => !TLA.eq(TLA.intersection(Q1, Q2), TLA.Set())),
);

export const Ballot = TLA.Nat;

export const None = TLA.choose((v: string) => !TLA.isIn<unknown>(v, Ballot));

const Message = TLA.union(
  TLA.union(
    TLA.Record({ type: TLA.Set("1a"), bal: Ballot }),
    TLA.Record({
      type: TLA.Set("1b"),
      acc: Acceptor,
      bal: Ballot,
      mbal: TLA.union(Ballot, TLA.Set(-1)),
      mval: TLA.union(Value, TLA.Set(None)),
    }),
  ),
  TLA.union(
    TLA.Record({ type: TLA.Set("2a"), bal: Ballot, val: Value }),
    TLA.Record({ type: TLA.Set("2b"), acc: Acceptor, bal: Ballot, val: Value }),
  ),
);

export const vars = (s: State) => [s.maxBal, s.maxVBal, s.maxVal, s.msgs];

export const TypeOK = (s: State) =>
  TLA.isIn(s.maxBal, TLA.Fn(Acceptor, TLA.union(Ballot, TLA.Set(-1)))) &&
  TLA.isIn(s.maxVBal, TLA.Fn(Acceptor, TLA.union(Ballot, TLA.Set(-1)))) &&
  TLA.isIn(s.maxVal, TLA.Fn(Acceptor, TLA.union(Value, TLA.Set(None)))) &&
  TLA.isSubset(s.msgs, Message);

export const Init = (s: State) =>
  TLA.eq(
    s.maxBal,
    TLA.mapsTo(Acceptor, () => -1),
  ) &&
  TLA.eq(
    s.maxVBal,
    TLA.mapsTo(Acceptor, () => -1),
  ) &&
  TLA.eq(
    s.maxVal,
    TLA.mapsTo(Acceptor, () => None),
  ) &&
  TLA.eq(s.msgs, TLA.Set());

const Send = (pre: State, post: State, m: Message) =>
  TLA.eq(post.msgs, TLA.union(pre.msgs, TLA.Set(m)));

const Phase1a = (pre: State, post: State, b: number) =>
  Send(pre, post, { type: "1a", bal: b }) &&
  TLA.eq([post.maxBal, post.maxVBal, post.maxVal], [pre.maxBal, pre.maxVBal, pre.maxVal]);

const Phase1b = (pre: State, post: State, a: string) =>
  TLA.exists(
    pre.msgs,
    (m) =>
      m.type === "1a" &&
      m.bal > pre.maxBal[a] &&
      TLA.eq(post.maxBal, TLA.except(pre.maxBal, a, m.bal)) &&
      Send(pre, post, {
        type: "1b",
        acc: a,
        bal: m.bal,
        mbal: pre.maxVBal[a],
        mval: pre.maxVal[a],
      }),
  ) && TLA.eq([post.maxVBal, post.maxVal], [pre.maxVBal, pre.maxVal]);

const Phase2a = (pre: State, post: State, b: number, v: string) =>
  !TLA.exists(pre.msgs, (m) => m.type === "2a" && m.bal === b) &&
  TLA.exists(Quorum, (Q) => {
    const Q1b = TLA.filter(pre.msgs, (m) => m.type === "1b" && TLA.isIn(m.acc, Q) && m.bal === b);
    const Q1bv = TLA.filter(Q1b, (m) => m.type === "1b" && m.mbal >= 0);
    return (
      TLA.forall(Q, (a) => TLA.exists(Q1b, (m) => m.type === "1b" && m.acc === a)) &&
      (TLA.eq(Q1bv, TLA.Set()) ||
        TLA.exists(
          Q1bv,
          (m) =>
            m.type === "1b" &&
            m.mval === v &&
            TLA.forall(Q1bv, (mm) => mm.type === "1b" && m.mbal >= mm.mbal),
        ))
    );
  }) &&
  Send(pre, post, { type: "2a", bal: b, val: v }) &&
  TLA.eq([post.maxBal, post.maxVBal, post.maxVal], [pre.maxBal, pre.maxVBal, pre.maxVal]);

const Phase2b = (pre: State, post: State, a: string) =>
  TLA.exists(
    pre.msgs,
    (m) =>
      m.type === "2a" &&
      m.bal >= pre.maxBal[a] &&
      TLA.eq(post.maxBal, TLA.except(pre.maxBal, a, m.bal)) &&
      TLA.eq(post.maxVBal, TLA.except(pre.maxVBal, a, m.bal)) &&
      TLA.eq(post.maxVal, TLA.except(pre.maxVal, a, m.val)) &&
      Send(pre, post, { type: "2b", acc: a, bal: m.bal, val: m.val }),
  );

export const Next = (pre: State, post: State) =>
  TLA.exists(
    Ballot,
    (b) => Phase1a(pre, post, b) || TLA.exists(Value, (v) => Phase2a(pre, post, b, v)),
  ) || TLA.exists(Acceptor, (a) => Phase1b(pre, post, a) || Phase2b(pre, post, a));

export const Spec = (s: State) => Init(s) && TLA.always(Next, vars);

const votes = (s: State) =>
  TLA.mapsTo(Acceptor, (a) =>
    TLA.map(
      TLA.filter(s.msgs, (mm) => mm.type === "2b" && mm.acc === a),
      (m): readonly [number, string] => [m.bal, m.type === "2b" ? m.val : None],
    ),
  );

export const Inv = (s: State) =>
  TypeOK(s) &&
  TLA.forall(Acceptor, (a) => s.maxBal[a] >= s.maxVBal[a]) &&
  TLA.forall(Acceptor, (a) =>
    s.maxVBal[a] === -1 ? s.maxVal[a] === None : TLA.isIn([s.maxVBal[a], s.maxVal[a]], votes(s)[a]),
  ) &&
  TLA.forall(
    s.msgs,
    (m) =>
      (!(m.type === "1b") ||
        (s.maxBal[m.acc] >= m.bal &&
          (!(m.mbal >= 0) || TLA.isIn([m.mbal, m.mval], votes(s)[m.acc])))) &&
      (!(m.type === "2a") ||
        (TLA.exists(Quorum, (Q) =>
          V.ShowsSafeAt({ votes: votes(s), maxBal: s.maxBal }, Q, m.bal, m.val),
        ) &&
          TLA.forall(
            s.msgs,
            (mm) => !(mm.type === "2a" && mm.bal === m.bal) || mm.val === m.val,
          ))) &&
      (!(m.type === "2b") ||
        (s.maxVBal[m.acc] >= m.bal &&
          TLA.exists(s.msgs, (mm) => mm.type === "2a" && mm.bal === m.bal && mm.val === m.val))),
  );

export const Invariance = TLA.theorem((s: State) => !Spec(s) || TLA.always(Inv));

export const Implementation = TLA.theorem(
  (s: State) => !Spec(s) || V.Spec({ votes: votes(s), maxBal: s.maxBal }),
);
