import { TLA } from "tla";

// The fiber of Effect-TS/effect#12228, with the bodies of its methods as Effect writes them.
const maxInlineSteps = 32;

interface Exit {
  readonly kind: "exit";
  readonly value: number;
}

interface Yielded {
  readonly kind: "yield";
}

type Step = Exit | Yielded;

interface Frame {
  readonly contA: (value: number, fiber: Fiber) => Step;
}

const Yield: Yielded = Object.freeze({ kind: "yield" });

const exitSucceed = (value: number): Exit => ({ kind: "exit", value });

export class Fiber {
  _stack: Frame[] = [];
  _yielded: Exit | undefined = undefined;
  currentOpCount = 0;

  getCont(): Frame | undefined {
    while (true) {
      const op = this._stack.pop();
      if (!op) return undefined;
      if (op.contA !== undefined) return op;
    }
  }

  map(added: 1): void {
    this._stack.push({ contA: (value) => exitSucceed(value + added) });
  }

  yieldWith(value: Exit): Step {
    this._yielded = value;
    return Yield;
  }

  succeedWith(value: number): Step {
    if ((++this.currentOpCount & (maxInlineSteps - 1)) === 0) {
      return exitSucceed(value);
    }
    const cont = this.getCont();
    return cont ? cont.contA(value, this) : this.yieldWith(exitSucceed(value));
  }
}

const suspend = (thunk: () => Step): Step => thunk();

const runLoop = (count: number, turn: () => void): number => {
  let turns = 0;
  while (turns < count) {
    turn();
    turns += 1;
  }
  return turns;
};

TLA.contract(
  Fiber.prototype.yieldWith,
  ({ this: fiber, args: [value], post, exit }) =>
    exit.ok &&
    exit.value === Yield &&
    post(() => fiber._yielded) === value &&
    TLA.modifies(() => [fiber._yielded]),
);

TLA.contract(Fiber.prototype.getCont, ({ this: fiber, pre, post, exit }) => {
  const frame = pre(() => fiber._stack.at(-1));
  if (frame === undefined) return exit.ok && exit.value === undefined && TLA.modifies(() => []);
  return (
    exit.ok &&
    exit.value === frame &&
    post(() => fiber._stack) === pre(() => fiber._stack) &&
    TLA.eq(
      post(() => fiber._stack),
      pre(() => fiber._stack.slice(0, -1)),
    ) &&
    TLA.modifies(() => [fiber._stack])
  );
});

TLA.contract(Fiber.prototype.succeedWith, ({ this: fiber, args: [value], pre, post, exit }) => {
  const count = pre(() => fiber.currentOpCount) + 1;
  const frame = pre(() => fiber._stack.at(-1));
  if (count % maxInlineSteps === 0) {
    return (
      exit.ok &&
      TLA.eq(exit.value, exitSucceed(value)) &&
      TLA.modifies(() => [fiber.currentOpCount])
    );
  }
  if (frame === undefined) {
    return (
      exit.ok &&
      exit.value === Yield &&
      TLA.eq(
        post(() => fiber._yielded),
        exitSucceed(value),
      ) &&
      TLA.modifies(() => [fiber.currentOpCount, fiber._yielded])
    );
  }
  const calls = TLA.assumes(frame.contA, ({ args: [, running] }) =>
    TLA.modifies(() => [running._stack, running._yielded, running.currentOpCount]),
  );
  return (
    calls.length === 1 &&
    calls[0].this === frame &&
    calls[0].args[0] === value &&
    calls[0].args[1] === fiber &&
    TLA.eq(exit, calls[0].exit) &&
    TLA.modifies(() => [fiber._stack, fiber._yielded, fiber.currentOpCount])
  );
});

TLA.contract(suspend, ({ args: [thunk], exit }) => {
  const calls = TLA.assumes(thunk, () => TLA.modifies(() => []));
  return calls.length === 1 && TLA.eq(exit, calls[0].exit) && TLA.modifies(() => []);
});

TLA.loopInvariant(
  runLoop,
  ({ args: [count], locals }) => locals.turns >= 0 && (locals.turns <= count || locals.turns === 0),
);

TLA.contract(runLoop, ({ args: [count, turn], exit }) => {
  TLA.assumes(turn, () => TLA.modifies(() => []));
  return !exit.ok || exit.value === Math.max(count, 0);
});

TLA.constraint((fiber: Fiber) => fiber._stack.length <= 1 && fiber.currentOpCount <= 1);
