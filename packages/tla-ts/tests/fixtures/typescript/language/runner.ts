import { TLA } from "tla";

export class Runner {
  count = 0;

  twice(run: (value: number) => number, value: number) {
    this.count += 1;
    return run(run(value));
  }
}

const runner = new Runner();

const increase = (value: number) => {
  if (value > 3) throw new RangeError("The value is too big");
  return value + 1;
};

export const go = (value: 1 | 2 | 3 | 4) => {
  if (runner.count < 2) runner.twice(increase, value);
};

TLA.contract(Runner.prototype.twice, ({ this: self, args: [run, value], pre, post, exit }) => {
  const calls = TLA.assumes(
    run,
    (call) => (call.exit.ok || call.exit.error instanceof RangeError) && TLA.modifies(() => []),
  );
  const last = calls.at(-1);
  return (
    post(() => self.count) === pre(() => self.count) + 1 &&
    calls[0].args[0] === value &&
    calls.length === (calls[0].exit.ok ? 2 : 1) &&
    (calls[0].exit.ok === false || calls[1].args[0] === calls[0].exit.value) &&
    TLA.eq(exit, last?.exit) &&
    TLA.modifies(() => [self.count])
  );
});
