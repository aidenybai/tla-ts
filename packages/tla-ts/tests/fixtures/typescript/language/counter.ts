import { TLA } from "tla";

export class Counter {
  total = 0;

  add(count: 0 | 1 | 2 | 3) {
    let left: number = count;
    while (left > 0) {
      this.total += 1;
      left -= 1;
    }
    return this.total;
  }
}

TLA.loopInvariant(
  Counter.prototype.add,
  ({ this: counter, args: [count], locals, pre, post }) =>
    locals.left >= 0 &&
    post(() => counter.total) === pre(() => counter.total) + count - locals.left,
);

TLA.contract(
  Counter.prototype.add,
  ({ this: counter, args: [count], pre, post, exit }) =>
    exit.ok &&
    exit.value === pre(() => counter.total) + count &&
    post(() => counter.total) === exit.value &&
    TLA.modifies(() => [counter.total]),
);

TLA.constraint((counter: Counter) => counter.total < 4);
