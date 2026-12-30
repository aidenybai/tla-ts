import { Mutex } from "async-mutex";
import { getBalance, readBalance, writeBalance } from "#bank";

const mutex = new Mutex();

export const withdraw = (amount: 1 | 2) =>
  mutex.runExclusive(async () => {
    const balance = await readBalance();
    if (balance < amount) return false;
    await writeBalance(balance - amount);
    return true;
  });

export const isNeverOverdrawn = () => getBalance() >= 0;
