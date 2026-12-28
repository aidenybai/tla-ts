import { work } from "./hours";
import { TLA } from "tla";

interface State {
  spent: number;
}

export const Init = (state: State) => state.spent === 0;

export const Work = TLA.contract(
  work,
  ([minutes], pre: State, post: State) =>
    post.spent === (minutes > 0 ? pre.spent + minutes : pre.spent),
);

export const NonNegative = (state: State) => state.spent >= 0;
