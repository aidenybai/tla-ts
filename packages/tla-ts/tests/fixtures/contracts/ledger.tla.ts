import * as ledger from "./ledger";
import type { Account } from "./ledger";
import { TLA } from "tla";

type State = typeof ledger & { readonly held: number };

const credit = (state: State, id: Account, amount: number) => ({
  ...state.balances,
  [id]: state.balances[id] + amount,
});

export const Init = (state: State) =>
  TLA.forall(TLA.domain(state.balances), (id) => state.balances[id] === 0) &&
  state.transfers === 0 &&
  state.held === 0;

export const Deposit = TLA.contract(
  ledger.deposit,
  ([id, amount], pre: State, post: State, exit) =>
    amount > 0
      ? exit.ok &&
        TLA.eq(post, { ...pre, balances: credit(pre, id, amount), held: pre.held + amount })
      : !exit.ok && exit.error instanceof RangeError && TLA.eq(post, pre),
);

export const Withdraw = TLA.contract(
  ledger.withdraw,
  ([id, amount], pre: State, post: State, exit) =>
    amount > 0 && pre.balances[id] >= amount
      ? exit.ok &&
        exit.value &&
        TLA.eq(post, { ...pre, balances: credit(pre, id, -amount), held: pre.held - amount })
      : exit.ok && !exit.value && TLA.eq(post, pre),
);

export const Transfer = TLA.contract(
  ledger.transfer,
  ([from, to, amount], pre: State, post: State, exit) =>
    from !== to && amount > 0 && pre.balances[from] >= amount
      ? exit.ok &&
        exit.value &&
        post.balances[from] === pre.balances[from] - amount &&
        post.balances[to] === pre.balances[to] + amount &&
        TLA.forall(
          TLA.domain(pre.balances),
          (id) => id === from || id === to || post.balances[id] === pre.balances[id],
        ) &&
        post.transfers === pre.transfers + 1 &&
        post.held === pre.held
      : exit.ok && !exit.value && TLA.eq(post, pre),
);

export const Solvent = (state: State) =>
  TLA.forall(TLA.domain(state.balances), (id) => state.balances[id] >= 0);

export const Backed = (state: State) =>
  state.balances.alice + state.balances.bob + state.balances.carol === state.held;
