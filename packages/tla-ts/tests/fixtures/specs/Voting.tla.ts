import { TLA } from "tla";
import * as C from "./Consensus.tla";
import { Value } from "./Consensus.tla";

export declare const Acceptor: TLA.Set<string>;
export declare const Quorum: TLA.Set<TLA.Set<string>>;

export const QuorumAssumption = TLA.assume(
  TLA.forall(Quorum, (Q) => TLA.isSubset(Q, Acceptor)) &&
    TLA.forall(Quorum, (Q1, Q2) => !TLA.eq(TLA.intersection(Q1, Q2), TLA.Set())),
);

export const Ballot = TLA.Nat;

export interface State {
  votes: TLA.Function<string, TLA.Set<readonly [ballot: number, value: string]>>;
  maxBal: TLA.Function<string, number>;
}

export const TypeOK = (s: State) =>
  TLA.isIn(s.votes, TLA.Fn(Acceptor, TLA.SUBSET(TLA.Tuple(Ballot, Value)))) &&
  TLA.isIn(s.maxBal, TLA.Fn(Acceptor, TLA.union(Ballot, TLA.Set(-1))));

export const VotedFor = (s: State, a: string, b: number, v: string) => TLA.isIn([b, v], s.votes[a]);

export const ChosenAt = (s: State, b: number, v: string) =>
  TLA.exists(Quorum, (Q) => TLA.forall(Q, (a) => VotedFor(s, a, b, v)));

export const chosen = (s: State) =>
  TLA.filter(Value, (v) => TLA.exists(Ballot, (b) => ChosenAt(s, b, v)));

export const DidNotVoteAt = (s: State, a: string, b: number) =>
  TLA.forall(Value, (v) => !VotedFor(s, a, b, v));

export const CannotVoteAt = (s: State, a: string, b: number) =>
  s.maxBal[a] > b && DidNotVoteAt(s, a, b);

export const NoneOtherChoosableAt = (s: State, b: number, v: string) =>
  TLA.exists(Quorum, (Q) => TLA.forall(Q, (a) => VotedFor(s, a, b, v) || CannotVoteAt(s, a, b)));

export const SafeAt = (s: State, b: number, v: string) =>
  TLA.forall(TLA.range(0, b - 1), (c) => NoneOtherChoosableAt(s, c, v));

export const AllSafeAtZero = TLA.theorem((s: State) => TLA.forall(Value, (v) => SafeAt(s, 0, v)));

export const ChoosableThm = TLA.theorem((s: State) =>
  TLA.forall(Ballot, (b) =>
    TLA.forall(Value, (v) => !ChosenAt(s, b, v) || NoneOtherChoosableAt(s, b, v)),
  ),
);

export const OneValuePerBallot = (s: State) =>
  TLA.forall(Acceptor, (a1, a2) =>
    TLA.forall(Ballot, (b) =>
      TLA.forall(
        Value,
        (v1, v2) => !(VotedFor(s, a1, b, v1) && VotedFor(s, a2, b, v2)) || v1 === v2,
      ),
    ),
  );

export const VotesSafe = (s: State) =>
  TLA.forall(Acceptor, (a) =>
    TLA.forall(Ballot, (b) => TLA.forall(Value, (v) => !VotedFor(s, a, b, v) || SafeAt(s, b, v))),
  );

export const Inv = (s: State) => TypeOK(s) && VotesSafe(s) && OneValuePerBallot(s);

export const ShowsSafeAt = (s: State, Q: TLA.Set<string>, b: number, v: string) =>
  TLA.forall(Q, (a) => s.maxBal[a] >= b) &&
  TLA.exists(
    TLA.range(-1, b - 1),
    (c) =>
      (!(c !== -1) || TLA.exists(Q, (a) => VotedFor(s, a, c, v))) &&
      TLA.forall(TLA.range(c + 1, b - 1), (d) => TLA.forall(Q, (a) => DidNotVoteAt(s, a, d))),
  );

export const ShowsSafety = TLA.theorem(
  (s: State) =>
    !Inv(s) ||
    TLA.forall(Quorum, (Q) =>
      TLA.forall(Ballot, (b) =>
        TLA.forall(Value, (v) => !ShowsSafeAt(s, Q, b, v) || SafeAt(s, b, v)),
      ),
    ),
);

export const Init = (s: State) =>
  TLA.eq(
    s.votes,
    TLA.mapsTo(Acceptor, () => TLA.Set()),
  ) &&
  TLA.eq(
    s.maxBal,
    TLA.mapsTo(Acceptor, () => -1),
  );

export const IncreaseMaxBal = (pre: State, post: State, a: string, b: number) =>
  b > pre.maxBal[a] && TLA.eq(post, { ...pre, maxBal: TLA.except(pre.maxBal, a, b) });

export const VoteFor = (pre: State, post: State, a: string, b: number, v: string) =>
  pre.maxBal[a] <= b &&
  TLA.forall(pre.votes[a], (vt) => vt[0] !== b) &&
  TLA.forall(TLA.difference(Acceptor, TLA.Set(a)), (c) =>
    TLA.forall(pre.votes[c], (vt) => !(vt[0] === b) || vt[1] === v),
  ) &&
  TLA.exists(Quorum, (Q) => ShowsSafeAt(pre, Q, b, v)) &&
  TLA.eq(post, {
    votes: TLA.except(pre.votes, a, TLA.union(pre.votes[a], TLA.Set([b, v]))),
    maxBal: TLA.except(pre.maxBal, a, b),
  });

export const Next = (pre: State, post: State) =>
  TLA.exists(Acceptor, (a) =>
    TLA.exists(
      Ballot,
      (b) =>
        IncreaseMaxBal(pre, post, a, b) || TLA.exists(Value, (v) => VoteFor(pre, post, a, b, v)),
    ),
  );

export const Spec = (s: State) => Init(s) && TLA.always(Next);

export const Invariance = TLA.theorem((s: State) => !Spec(s) || TLA.always(Inv));

export const Implementation = TLA.theorem((s: State) => !Spec(s) || C.Spec({ chosen: chosen(s) }));
