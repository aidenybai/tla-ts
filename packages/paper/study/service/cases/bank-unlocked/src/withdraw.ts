import { getBalance, readBalance, writeBalance } from "#bank";

export const withdraw = async (amount: 1 | 2) => {
  const balance = await readBalance();
  if (balance < amount) return false;
  await writeBalance(balance - amount);
  return true;
};

export const isNeverOverdrawn = () => getBalance() >= 0;
