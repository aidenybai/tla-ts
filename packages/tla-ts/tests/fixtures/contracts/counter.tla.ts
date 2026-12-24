import * as counter from "./counter";
import { TLA } from "tla";

type State = typeof counter;

export const Init = (state: State) => state.count === 0;

export const Increment = TLA.contract(counter.increment, ([n], pre: State, post: State) =>
  n > 0 ? post.count === pre.count + n : post.count === pre.count,
);

export const Reset = TLA.contract(
  counter.reset,
  (_args, _pre: State, post: State) => post.count === 0,
);

export const NonNegative = () => counter.count >= 0;
