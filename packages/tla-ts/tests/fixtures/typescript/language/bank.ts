import { TLA } from "tla";

let balance = 2;

export const withdraw = (amount: 1 | 2) => {
  if (amount > balance) throw new Error("The balance is too low");
  balance -= amount;
  return balance;
};

export const deposit = () => {
  if (balance < 3) balance += 1;
};

TLA.init(() => balance === 2);

TLA.invariant(() => balance >= 0);

TLA.invariant(() => {
  const before = balance;
  try {
    withdraw(1);
  } catch {
    return balance === before;
  }
  return balance === before - 1;
});

TLA.contract(withdraw, ({ args: [amount], pre, post, exit }) => {
  const before = pre(() => balance);
  if (before < amount) return !exit.ok && TLA.unchanged(() => balance);
  return (
    exit.ok &&
    exit.value === before - amount &&
    post(() => balance) === exit.value &&
    TLA.modifies(() => [balance])
  );
});
