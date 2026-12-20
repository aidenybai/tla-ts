// Accounts that local functions change: closures that read and write the state and the locals
// around them, callbacks to helpers and to map and every, functions that make functions, a
// default parameter and a hoisted function declaration.
let balances: number[] = [0, 0, 0];
let total = 0;
let notes: Set<string> = new Set();

const applyTwice = (apply: (amount: number) => void, amount: number) => {
  apply(amount);
  apply(amount);
};

const makeFloor = (low: number) => (value: number) => Math.max(value, low);

export const deposit = (account: 0 | 1 | 2, amount: number) => {
  const floor = makeFloor(0);
  let credited = 0;
  const credit = (value: number, note = "credit") => {
    const added = floor(value);
    balances[account] += added;
    credited += added;
    notes.add(note);
  };
  applyTwice(credit, amount);
  if (amount > 100) bonus();
  total += credited;
  function bonus() {
    credit(1, "bonus");
  }
};

export const reset = () => {
  balances = balances.map(() => 0);
  total = 0;
};

export const isNonNegative = () => balances.every((balance) => balance >= 0) && total >= 0;

export const notesKnown = () => !notes.has("debit");
