import { earn } from "./account";
import { TLA } from "tla";

interface State {
  account: { earned: number; visits: number };
}

export const Init = (state: State) => state.account.earned === 0 && state.account.visits === 0;

export const Earn = TLA.contract(earn, ([size], pre: State, post: State, exit) =>
  size > 0
    ? exit.ok &&
      exit.value &&
      TLA.eq(post.account, {
        earned: pre.account.earned + size,
        visits: pre.account.visits + 1,
      })
    : exit.ok && !exit.value && TLA.eq(post, pre),
);

export const PaidPerVisit = (state: State) => state.account.earned >= state.account.visits;
