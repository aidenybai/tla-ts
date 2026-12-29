import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createRandom } from "./random";
import { createStepEngineHarness, type EngineResult } from "./step-engine-harness";
import { GATE, LATE_PLACES, nameHeld, PLACES } from "./held-places";

const harness = createStepEngineHarness();
const checkModel = (source: string, fileName?: string) =>
  harness.checkModel(source, "differential", fileName, undefined, {
    config: "CHECK_DEADLOCK FALSE",
  });

const getOrder = (left: string, right: string) =>
  `${left} < ${right} ? "less" : ${left} > ${right} ? "greater" : "equal"`;

const getModel = (declarations: string, hold: string, compare: string) => `${GATE}${declarations}
let phase = 0;
let order = "";
export const hold = () => {
  if (phase !== 0) return;
  phase = 1;
  ${hold}
};
export const compare = async () => {
  if (phase !== 1) return;
  phase = 2;
  ${compare}
};
`;

const STATES_BEFORE_COMPARISON = 2;
const expectOutcomes = (result: EngineResult, count: number) => {
  expect(result.message).toBeUndefined();
  expect(result.distinct).toBe(STATES_BEFORE_COMPARISON + count);
};

describe.each([...PLACES, ...LATE_PLACES])("keeps a time of the host's clock in $name", (place) => {
  it("apart from a later read", async () => {
    const result = await checkModel(
      getModel(
        nameHeld(place.declare, "held"),
        `Date.now();\n  ${nameHeld(place.store("Date.now()"), "held")}`,
        `const time = ${nameHeld(place.load, "held")};
  const now = Date.now();
  order = ${getOrder("time", "now")};`,
      ),
    );
    expectOutcomes(result, 3);
  });

  it("as the difference of two reads", async () => {
    const result = await checkModel(
      getModel(
        nameHeld(place.declare, "held"),
        `Date.now();
  const first = Date.now();
  const second = Date.now();
  ${nameHeld(place.store("second - first"), "held")}`,
        `const elapsed = ${nameHeld(place.load, "held")};
  order = ${getOrder("elapsed", "0")};`,
      ),
    );
    expectOutcomes(result, 3);
  });
});

describe.each([
  ["change", "neighbor.changes += 1;"],
  ["replace", "neighbor = { changes: neighbor.changes + 1 };"],
  ["read the clock and change", "Date.now();\n  neighbor.changes += 1;"],
])("through two steps that %s another object", (_verb, change) => {
  it.each([...PLACES, ...LATE_PLACES])("keeps a time in $name", async (place) => {
    const result = await checkModel(
      getModel(
        `let neighbor = { changes: 0 };
export const change = () => {
  if (phase !== 1 || neighbor.changes === 2) return;
  ${change}
};
${nameHeld(place.declare, "held")}`,
        `Date.now();\n  ${nameHeld(place.store("Date.now()"), "held")}`,
        `const time = ${nameHeld(place.load, "held")};
  const now = Date.now();
  order = ${getOrder("time", "now")};`,
      ),
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(1 + 3 * (1 + 3));
  });
});

it("keeps a time through two steps that clear it and write it back", async () => {
  const result = await checkModel(
    getModel(
      `const held = { time: 0 };
const neighbor = { changes: 0 };
export const change = () => {
  if (phase !== 1 || neighbor.changes === 2) return;
  const time = held.time;
  held.time = 0;
  held.time = time;
  neighbor.changes += 1;
};`,
      "Date.now();\n  held.time = Date.now();",
      `const now = Date.now();
  order = ${getOrder("held.time", "now")};`,
    ),
  );
  expect(result.message).toBeUndefined();
  expect(result.distinct).toBe(1 + 3 * (1 + 3));
});

it("keeps a time that a module threw while it was evaluated", async () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-thrown-time-"));
  writeFileSync(join(directory, "thrower.ts"), "throw Date.now();\n");
  const result = await checkModel(
    getModel(
      `export const read = async () => {
  if (phase !== 2) return;
  phase = 3;
  const time: any = await import("./thrower.ts").catch((error: unknown) => error);
  const now = Date.now();
  order = ${getOrder("time", "now")};
};`,
      "",
      `Date.now();
  await import("./thrower.ts").catch(() => {});`,
    ),
    join(directory, "spec.ts"),
  );
  rmSync(directory, { recursive: true, force: true });
  expectOutcomes(result, 1 + 3);
});

const TIME_CASES: [name: string, hold: string, compare: string, outcomes: number][] = [
  [
    "the order of two reads",
    "performance.now();\n  first = performance.now();\n  second = performance.now();",
    `order = ${getOrder("first", "second")};`,
    2,
  ],
  [
    "the last read of a clock that never goes back",
    "performance.now();\n  first = performance.now();",
    `const now = performance.now();\n  order = ${getOrder("first", "now")};`,
    2,
  ],
  [
    "the last read where nothing else holds it",
    "first = performance.now();\n  performance.now();",
    `const now = performance.now();\n  order = ${getOrder("first", "now")};`,
    2,
  ],
  [
    "an elapsed time with its two reads",
    "performance.now();\n  first = performance.now();\n  second = performance.now();\n  elapsed = second - first;",
    `order = ${getOrder("elapsed", "second - first")};`,
    1,
  ],
  [
    "an elapsed time without its two reads",
    "performance.now();\n  const start = performance.now();\n  elapsed = performance.now() - start;",
    `order = ${getOrder("elapsed", "0")};\n  elapsed = 0;`,
    2,
  ],
  [
    "a sum of elapsed times",
    `performance.now();
  const start = performance.now();
  const middle = performance.now();
  const pause = performance.now();
  elapsed = middle - start + (performance.now() - pause);`,
    `order = ${getOrder("elapsed", "0")};\n  elapsed = 0;`,
    2,
  ],
];

it.each(TIME_CASES)("keeps %s", async (_name, hold, compare, outcomes) => {
  const result = await checkModel(
    getModel("let first = 0;\nlet second = 0;\nlet elapsed = 0;", hold, compare),
  );
  expectOutcomes(result, outcomes);
});

it("gives a step that reads the clock and keeps no time the state it started in", async () => {
  const result = await checkModel(`let reads = 0;
export const read = () => {
  Date.now();
  reads = 0;
};
`);
  expect(result.distinct).toBe(1);
});

describe("stops where a state can't hold", () => {
  it.each([
    [
      "a time in a message that waits",
      "held = new MessageChannel(); held.port1.postMessage(Date.now());",
      "can't keep pending work",
    ],
    [
      "a time in an interval",
      "held = setInterval(() => {}, 1, Date.now());",
      "can't run setInterval in a model yet",
    ],
    [
      "a time in a FinalizationRegistry",
      "held = new FinalizationRegistry(() => {}); held.register(gate, Date.now());",
      "can't keep an object of class finalizationRegistry",
    ],
    [
      "a time in a DisposableStack",
      "held = new DisposableStack(); held.adopt(Date.now(), () => {});",
      "can't keep an object of class disposableStack",
    ],
  ])("%s", async (_name, hold, message) => {
    const result = await checkModel(getModel("let held: any;", hold, "order = typeof held;"));
    expect(result.message).toContain(message);
  });
});

describe("gives the outcomes that the reads allow", () => {
  it.each(Array.from({ length: 100 }, (_value, seed) => seed))("at seed %d", async (seed) => {
    const random = createRandom(seed);
    const left = PLACES[random() % PLACES.length];
    const right = PLACES[random() % PLACES.length];
    const isOneRead = random() % 2 === 0;
    const skip = () => "Date.now();\n  ".repeat(random() % 3);
    const result = await checkModel(
      getModel(
        `${nameHeld(left.declare, "left")}\n${nameHeld(right.declare, "right")}`,
        `${skip()}const first = Date.now();
  ${skip()}const second = ${isOneRead ? "first" : "Date.now()"};
  ${skip()}${nameHeld(left.store("first"), "left")}
  ${nameHeld(right.store("second"), "right")}`,
        `const early = ${nameHeld(left.load, "left")};
  const late = ${nameHeld(right.load, "right")};
  order = ${getOrder("early", "late")};`,
      ),
    );
    expectOutcomes(result, isOneRead ? 1 : 3);
  });
});
