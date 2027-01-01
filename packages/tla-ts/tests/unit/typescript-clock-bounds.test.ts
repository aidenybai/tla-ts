import { expect, it } from "vite-plus/test";
import { createRandom } from "./random";
import { createStepEngineHarness } from "./step-engine-harness";

const harness = createStepEngineHarness();

const DEFINITIONS = String.raw`TestOrders == [lt |-> "lt", eq |-> "eq", gt |-> "gt"]
TestOdd(k) == Num(NumFromBigNat(FALSE, <<2 * k + 1>>, -10))
TestLast(t, i, j) ==
  LET x == IF i = 0 THEN j ELSE i IN
  IF (i # 0 /\ j # 0) \/ t.nodes[x].kind # "read" THEN ClockInf
  ELSE IF t.nodes[x].clock = "date" THEN ClockBound(BigIntShift(BigIntMul(BigIntFromInt(86400000), BigIntFromInt(100000000)), 9), TRUE)
  ELSE IF i = 0 THEN ClockZero ELSE ClockBound(BigIntFromInt(1000000000), TRUE)
TestFixed(d) == TLCEval([i \in DOMAIN d |-> TLCEval([j \in DOMAIN d |-> d[i][j]])])
TestAfter(r) == [r EXCEPT !.s.time.bounds = TestFixed(@)]
RECURSIVE TestClosed(_, _)
TestClosed(d, x) ==
  IF x \notin DOMAIN d THEN d
  ELSE TestClosed(TestFixed([i \in DOMAIN d |-> [j \in DOMAIN d |-> ClockMin(d[i][j], ClockSum(d[i][x], d[x][j]))]]), x + 1)
TestRaised(s, seed) ==
  LET d == s.time.bounds
      raised(i, j) == IF seed % 2 = 0 THEN TestLast(s.time, i, j) ELSE ClockSum(d[i][j], ClockBound(BigIntFromInt(seed * 64), TRUE))
  IN [s EXCEPT !.time.bounds = TestClosed(TestFixed([i \in DOMAIN d |-> [j \in DOMAIN d |->
       IF i # j /\ (i * 7 + j * 5 + seed) % 3 = 0 THEN ClockMin(ClockInf, raised(i, j)) ELSE d[i][j]]]), 0)]
TestRun(s, x, y, k) == ClockCompare([s EXCEPT !.time.forced = <<k>>, !.time.taken = <<>>], x, y, TestOrders, "none")
TestRuns(s, x, y) ==
  LET first == TestRun(s, x, y, 1)
      count == IF first.s.time.taken = <<>> THEN 1 ELSE first.s.time.taken[1].count
  IN {first.b} \cup {TestRun(s, x, y, k).b : k \in 2..count}
TestOutcomes(s, seed, x, y) ==
  LET real == TestRuns(s, x, y)
      raised == TestRuns(TestRaised(s, seed), x, y)
  IN <<real \subseteq raised, Cardinality(raised) - Cardinality(real)>>`;

const createCase = (seed: number) => {
  const random = createRandom(seed);
  const pick = <Item>(items: readonly Item[]) => items[random() % items.length];
  const isPerf = random() % 3 !== 0;
  const definitions: string[] = [];
  const times: string[] = [];
  const spans: string[] = [];
  const sums: string[] = [];
  let last = "s0";
  const add = (value: string, results: string[]) => {
    const name = `r${definitions.length + 1}`;
    definitions.push(`${name} == TestAfter(${value})`);
    last = `${name}.s`;
    results.push(`Val(${name})`);
  };
  const getNumber = () =>
    random() % 4 === 0 ? `TestOdd(${random() % 2000})` : `IntV(${pick([0, 0, 1, 2, 5, 50, 100])})`;
  const getOperands = () => {
    const left = pick([times, spans, spans, sums].filter((items) => items.length > 0));
    return [pick(left), left === times && random() % 2 === 0 ? pick(times) : getNumber()];
  };
  const compare = () => {
    const operands = getOperands();
    const name = `r${definitions.length + 1}`;
    definitions.push(
      `${name} == TestAfter(ClockCompare(${last}, ${operands.join(", ")}, TestOrders, "none"))`,
    );
    last = `${name}.s`;
  };
  for (let read = 0; read < 3; read++) {
    add(`ClockRead(${last}, "${isPerf ? "perf" : "date"}")`, times);
    if (times.length > 1)
      add(`ClockArith(${last}, ${times[read]}, "-", ${pick(times.slice(0, -1))})`, spans);
    if (random() % 2 === 0) compare();
  }
  if (isPerf) add(`ClockArith(${last}, ${spans[0]}, "+", ${spans[1]})`, sums);
  if (random() % 2 === 0) compare();
  const operands = Array.from({ length: 4 }, getOperands);
  const choices = Array.from({ length: 12 }, () => pick([1, 1, 2]));
  return `LET s0 == [time |-> [ClockStart EXCEPT !.forced = <<${choices.join(", ")}>>]]
      ${definitions.join("\n      ")}
  IN <<${operands.map((pair) => `TestOutcomes(${last}, ${1 + (random() % 30)}, ${pair.join(", ")})`).join(", ")}>>`;
};

const SOURCE = `let last = 0;
export const run = () => {
  last = Date.now();
};
`;

it.each([0, 1, 2, 3, 4, 5])(
  "allows every outcome of the real bounds with raised bounds, group %s",
  async (group) => {
    const cases = Array.from({ length: 25 }, (_value, index) => createCase(group * 25 + index + 1));
    const assumption = cases.map((text) => `PrintT(${text})`).join("\n       /\\ ");
    const result = await harness.checkModel(
      SOURCE,
      "default",
      undefined,
      ["\n====", `\n${DEFINITIONS}\nASSUME ${assumption}\n====`],
      { config: "CHECK_DEADLOCK FALSE" },
    );
    expect(result.message).toBeUndefined();
    const printed = result.prints.join("\n");
    expect(printed.match(/<<TRUE, \d>>/g)?.length).toBe(100);
    expect(printed).toMatch(/<<TRUE, [12]>>/);
  },
);
