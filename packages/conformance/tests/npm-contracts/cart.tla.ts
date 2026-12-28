import { add } from "./cart";
import { TLA } from "tla";

interface State {
  total: number;
}

export const Init = (state: State) => state.total === 0;

export const Add = TLA.contract(add, ([price], pre: State, post: State, exit) =>
  price > 0 && price <= 1000
    ? exit.ok && post.total === pre.total + price
    : !exit.ok && exit.error instanceof Error && post.total === pre.total,
);

export const NonNegative = (state: State) => state.total >= 0;
