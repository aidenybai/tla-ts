import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const checkProgram = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  const result = runCli(directory, ["model.ts"]);
  return { status: result.status, output: result.stdout + result.stderr };
};

const PROGRAM = `import { TLA } from "tla";
let count = 1;
const held = { count: 1 };
const items = [{ isDone: false }];
const set = (value: number) => {
  count = value;
};
export const raise = () => {
  set(5);
  held.count = 5;
  items[0].isDone = true;
};
`;

const COUNTER = `import { TLA } from "tla";
export class Counter {
  total = 0;
  add(count: 0 | 1) {
    this.total = Math.min(this.total + count, 3);
  }
}
`;

describe("a rule that assigns the state", () => {
  it.each([
    ["an invariant", `${PROGRAM}TLA.invariant(() => (count = 2) < 3);`, "count"],
    [
      "an invariant through another name",
      `${PROGRAM}TLA.invariant(() => {
  const own = held;
  own.count = 2;
  return held.count < 3;
});`,
      "own.count",
    ],
    [
      "an invariant in a callback",
      `${PROGRAM}TLA.invariant(() => items.every((item) => (item.isDone = true)));`,
      "item.isDone",
    ],
    [
      "an invariant that has a name",
      `${PROGRAM}const isSmall = () => (count = 2) < 3;
TLA.invariant(isSmall);`,
      "count",
    ],
    [
      "a law",
      `${PROGRAM}TLA.forall((step: 0 | 1) => {
  count = 2;
  return step < 2;
});`,
      "count",
    ],
    [
      "a rule about a step",
      `${PROGRAM}TLA.always((before: { count: number }) => {
  count++;
  return before.count > 0;
});`,
      "count",
    ],
    [
      "a contract",
      `${COUNTER}TLA.contract(Counter.prototype.add, ({ this: counter, exit }) => {
  counter.total = 7;
  return exit.ok && counter.total === 7;
});`,
      "counter.total",
    ],
    [
      "a loop invariant",
      `import { TLA } from "tla";
let total = 0;
export const add = (count: 0 | 1 | 2) => {
  let left: number = count;
  total = 0;
  while (left > 0) {
    total += 1;
    left -= 1;
  }
};
TLA.loopInvariant(add, () => {
  total = 9;
  return total === 9;
});`,
      "total",
    ],
  ])("is refused in %s", (_title, source, target) => {
    const result = checkProgram(source);
    expect(result.output).toContain(
      `A rule may only read the state, and this one changes ${target}: write === to compare, or call a function that makes the change`,
    );
    expect(result.status).toBe(255);
  });

  it("may call a function that changes the state, and may change its own values", () => {
    const result = checkProgram(`${PROGRAM}TLA.invariant(() => {
  const before = count;
  set(before + 1);
  const copy = { ...held };
  copy.count = 0;
  return count === before + 1 && copy.count < held.count;
});`);
    expect(result.output).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });
});
