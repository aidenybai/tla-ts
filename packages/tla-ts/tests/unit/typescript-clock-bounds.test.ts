import { expect, it } from "vite-plus/test";
import { createRandom } from "./random";
import { createStepEngineHarness } from "./step-engine-harness";

const harness = createStepEngineHarness();

const CASES_PER_GROUP = 25;
const DEFINITIONS = String.raw`TestOrders == [lt |-> "lt", eq |-> "eq", gt |-> "gt"]
TestLess == [lt |-> TRUE, eq |-> FALSE, gt |-> FALSE]
TestAtMost == [lt |-> TRUE, eq |-> TRUE, gt |-> FALSE]
TestEqual == [lt |-> FALSE, eq |-> TRUE, gt |-> FALSE]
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
       IF i # j /\ (i * 7 + j * 5 + seed) % 3 = 0 THEN raised(i, j) ELSE d[i][j]]]), 0)]
TestForced(s, forced) == [s EXCEPT !.time.forced = forced, !.time.taken = <<>>]
TestOutcomes(real, raised) == <<real \subseteq raised, Cardinality(raised) - Cardinality(real)>>`;

const createCase = (seed: number) => {
  const random = createRandom(seed);
  const pick = <Item>(items: readonly Item[]) => items[random() % items.length];
  const isPerf = random() % 3 !== 0;
  const times: string[] = [];
  const spans: string[] = [];
  const sums: string[] = [];
  let definitions: string[] = [];
  let outcomes: string[] = [];
  let count = 0;
  let last = `Test${seed}Start`;
  const define = (value: string) => {
    const name = `Test${seed}R${++count}`;
    definitions.push(`${name} == TestAfter(${value})`);
    last = `${name}.s`;
    return name;
  };
  const read = () => {
    times.push(`Val(${define(`ClockRead(${last}, "${isPerf ? "perf" : "date"}")`)})`);
  };
  const subtract = () => {
    const earlier = random() % (times.length - 1);
    const later = earlier + 1 + (random() % (times.length - 1 - earlier));
    const operands = random() % 2 === 0 ? [earlier, later] : [later, earlier];
    spans.push(
      `Val(${define(`ClockArith(${last}, ${times[operands[0]]}, "-", ${times[operands[1]]})`)})`,
    );
  };
  const addSpans = () => {
    sums.push(`Val(${define(`ClockArith(${last}, ${pick(spans)}, "+", ${pick(spans)})`)})`);
  };
  const getNumber = () =>
    random() % 4 === 0 ? `TestOdd(${random() % 2000})` : `IntV(${pick([0, 0, 1, 2, 5, 50, 100])})`;
  const compare = () => {
    const left = pick([times, spans, spans, sums, sums].filter((items) => items.length > 0));
    const isZero = left === sums && random() % 2 === 0;
    const right =
      left === times && random() % 2 === 0 ? pick(times) : isZero ? "IntV(0)" : getNumber();
    const truth = pick(["TestOrders", "TestLess", "TestAtMost", "TestEqual"]);
    outcomes.push(
      `${define(`ClockCompare(${last}, ${pick(left)}, ${right}, ${truth}, "none")`)}.b`,
    );
  };
  read();
  read();
  subtract();
  compare();
  if (random() % 2 === 0) compare();
  const choices = Array.from({ length: 6 }, () => pick([1, 1, 2]));
  const before = [
    `Test${seed}Start == TestForced([time |-> ClockStart], <<${choices.join(", ")}>>)`,
    ...definitions,
  ];
  const start = last;
  definitions = [];
  outcomes = [];
  last = "q";
  const steps = [read, subtract, compare, ...(isPerf ? [addSpans, addSpans] : [])];
  for (let step = 0; step < 3; step++) pick(steps)();
  compare();
  compare();
  return `${before.join("\n")}
RECURSIVE Test${seed}Runs(_, _)
Test${seed}Runs(s, forced) ==
  LET q == TestForced(s, forced)
      ${definitions.join("\n      ")}
      taken == ${last}.time.taken
  IN {<<${outcomes.join(", ")}>>} \\cup
     UNION {UNION {Test${seed}Runs(s, [i \\in 1..(j - 1) |-> taken[i].choice] \\o <<b>>) : b \\in 2..taken[j].count} :
            j \\in (Len(forced) + 1)..Len(taken)}
ASSUME PrintT(TestOutcomes(Test${seed}Runs(${start}, <<>>), Test${seed}Runs(TestRaised(${start}, ${1 + (random() % 30)}), <<>>)))`;
};

const SOURCE = `let last = 0;
export const run = () => {
  last = Date.now();
};
`;

it.each([0, 1, 2, 3, 4, 5])(
  "allows every run of the real bounds with raised bounds, group %s",
  async (group) => {
    const cases = Array.from({ length: CASES_PER_GROUP }, (_value, index) =>
      createCase(group * CASES_PER_GROUP + index + 1),
    );
    const result = await harness.checkModel(
      SOURCE,
      "default",
      undefined,
      ["\n====", `\n${DEFINITIONS}\n${cases.join("\n")}\n====`],
      { config: "CHECK_DEADLOCK FALSE" },
    );
    expect(result.message).toBeUndefined();
    expect(result.prints.filter((line) => !/^<<TRUE, \d+>>$/.test(line))).toEqual([]);
    expect(result.prints).toHaveLength(CASES_PER_GROUP);
    expect(result.prints.some((line) => line !== "<<TRUE, 0>>")).toBe(true);
  },
);
