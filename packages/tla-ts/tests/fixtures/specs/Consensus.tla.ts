import { TLA } from "tla";

export declare const Value: TLA.Set<string>;

export interface State {
  chosen: TLA.Set<string>;
}

export const TypeOK = (s: State) => TLA.isSubset(s.chosen, Value) && TLA.IsFiniteSet(s.chosen);

export const Init = (s: State) => TLA.eq(s.chosen, TLA.Set());

export const Next = (pre: State, post: State) =>
  TLA.eq(pre.chosen, TLA.Set()) && TLA.exists(Value, (v) => TLA.eq(post.chosen, TLA.Set(v)));

export const Spec = (s: State) => Init(s) && TLA.always(Next);

export const Inv = (s: State) => TypeOK(s) && TLA.Cardinality(s.chosen) <= 1;

export const Invariance = TLA.theorem((s: State) => !Spec(s) || TLA.always(Inv));
