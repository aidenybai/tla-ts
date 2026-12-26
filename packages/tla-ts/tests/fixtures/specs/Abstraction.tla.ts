import * as Operators from "./Operators.tla";
import { TLA } from "tla";

export interface State {
  readonly total: number;
}

interface Hidden {
  readonly queue: readonly number[];
}

const Inner = TLA.INSTANCE(Operators, { Workers: TLA.Set("a", "b"), Weight: (_worker) => 1 });

export const Half = TLA.divide(1, 2);
export const HalfIsReal = TLA.theorem(TLA.isIn(Half, TLA.Real) && 2 * Half === 1);
export const Unbounded = TLA.theorem(
  TLA.forall((value) => TLA.exists((other) => TLA.eq(other, value))) &&
    TLA.eq(
      TLA.choose((value) => !TLA.isIn(value, TLA.Int)),
      TLA.choose((value) => !TLA.isIn(value, TLA.Int)),
    ),
);

export const Hides = (state: State) =>
  TLA.EE((hidden: Hidden) => Inner.Spec({ count: state.total, queue: hidden.queue }));
export const HoldsForAll = (state: State) =>
  TLA.AA((hidden: Hidden) => !Inner.Spec({ count: state.total, queue: hidden.queue })) ||
  Hides(state);

export const Init = (state: State) => state.total === 0;
export const Grow = (pre: State, post: State) => post.total === pre.total + 1;
export const GrowTwice = (pre: State, post: State) => TLA.cdot(Grow, Grow)(pre, post);
export const Next = (pre: State, post: State) => Grow(pre, post) || GrowTwice(pre, post);
export const Spec = (state: State) => Init(state) && TLA.always(Next) && TLA.WF(Grow);
export const Labeled = (state: State) => TLA.label("Lower", state.total >= 0);
export const Guarantees = (state: State) =>
  TLA.whilePlus(TLA.always(Labeled), TLA.eventually(Grow)) || Init(state);

export const Correct = TLA.theorem((state: State) => !Spec(state) || TLA.always(Labeled));
