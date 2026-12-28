import * as meter from "./meter";
import { TLA } from "tla";

type State = typeof meter;

export const Init = (state: State) => state.shown === 0;

export const Add = TLA.contract(meter.add, ([size], pre: State, post: State, exit) =>
  size > 5
    ? !exit.ok && exit.error instanceof meter.LimitError && post.shown === pre.shown
    : exit.ok && post.shown === (size > pre.shown ? size : pre.shown),
);

export const Reset = TLA.contract(
  meter.reset,
  (_args, _pre: State, post: State) => post.shown === 0,
);

export const Bounded = (state: State) => state.shown >= 0 && state.shown <= 5;
