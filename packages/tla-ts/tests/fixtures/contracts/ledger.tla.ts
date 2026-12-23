import * as ledger from "./ledger";
import type { Account } from "./ledger";
import { domain, forall, ghost, next, prove, returns, throws, unchanged } from "tla-ts";

export const held = ghost(0);

const Total = () => ledger.balances.alice + ledger.balances.bob + ledger.balances.carol;

const Credited = (id: Account, amount: number) => ({
  ...ledger.balances,
  [id]: ledger.balances[id] + amount,
});

export const Init = () =>
  forall(domain(ledger.balances), (id) => ledger.balances[id] === 0) && ledger.transfers === 0;

export const Deposit = (id: Account, amount: number) =>
  amount > 0
    ? next(ledger.balances) === Credited(id, amount) &&
      next(held) === held + amount &&
      unchanged(ledger.transfers) &&
      returns()
    : throws(RangeError) && unchanged(ledger.balances, ledger.transfers, held);

export const Withdraw = (id: Account, amount: number) =>
  amount > 0 && ledger.balances[id] >= amount
    ? next(ledger.balances) === Credited(id, -amount) &&
      next(held) === held - amount &&
      unchanged(ledger.transfers) &&
      returns(true)
    : returns(false) && unchanged(ledger.balances, ledger.transfers, held);

export const Transfer = (from: Account, to: Account, amount: number) =>
  from !== to && amount > 0 && ledger.balances[from] >= amount
    ? next(ledger.balances[from]) === ledger.balances[from] - amount &&
      next(ledger.balances[to]) === ledger.balances[to] + amount &&
      forall(domain(ledger.balances), (id) =>
        id === from || id === to ? true : unchanged(ledger.balances[id]),
      ) &&
      next(ledger.transfers) === ledger.transfers + 1 &&
      unchanged(held) &&
      returns(true)
    : returns(false) && unchanged(ledger.balances, ledger.transfers, held);

export const Solvent = () => forall(domain(ledger.balances), (id) => ledger.balances[id] >= 0);
export const Backed = () => Total() === held;

prove(ledger, {
  init: Init,
  actions: { deposit: Deposit, withdraw: Withdraw, transfer: Transfer },
  invariants: [Solvent, Backed],
});
