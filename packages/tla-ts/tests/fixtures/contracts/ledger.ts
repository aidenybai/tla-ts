export type Account = "alice" | "bob" | "carol";

export const balances: Record<Account, number> = { alice: 0, bob: 0, carol: 0 };

export let transfers = 0;

export const deposit = (id: Account, amount: number) => {
  if (amount <= 0) throw new RangeError("A deposit must be positive");
  balances[id] += amount;
};

export const withdraw = (id: Account, amount: number) => {
  if (amount <= 0 || balances[id] < amount) return false;
  balances[id] -= amount;
  return true;
};

export const transfer = (from: Account, to: Account, amount: number) => {
  if (from === to || !withdraw(from, amount)) return false;
  deposit(to, amount);
  transfers += 1;
  return true;
};
