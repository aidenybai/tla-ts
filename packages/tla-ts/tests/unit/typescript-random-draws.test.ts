import { describe, expect, it } from "vite-plus/test";
import { GATE, nameHeld, type Place, PLACES } from "./held-places";
import { createStepEngineHarness, type CheckSettings } from "./step-engine-harness";

const harness = createStepEngineHarness();
const checkModel = (source: string, settings?: CheckSettings) =>
  harness.checkModel(source, "differential", undefined, undefined, {
    config: "CHECK_DEADLOCK FALSE",
    ...settings,
  });

const DRAWN_TEXT = "Math.random().toString(36).slice(2)";
const UNKNOWN_EQUALITY = "can't tell whether a value made from Math.random equals another";

const UNREADABLE = "can't read a value made from Math.random";

const KEY_PLACES: Place[] = [
  {
    name: "a property's key",
    declare: "let NAME: any = {};",
    store: (value) => `NAME = { [${value}]: 1 };`,
    load: "NAME",
  },
  {
    name: "a class field's key",
    declare: "let NAME: any;",
    store: (value) => `NAME = class { [${value}] = 1; };`,
    load: "new NAME()",
  },
  {
    name: "a field's key in a class with a constructor",
    declare: "let NAME: any;",
    store: (value) => `NAME = class { [${value}] = 1; constructor() {} };`,
    load: "new NAME()",
  },
  {
    name: "the key of a field that holds a function",
    declare: "let NAME: any;",
    store: (value) => `NAME = class { [${value}] = () => 1; constructor() {} };`,
    load: "new NAME()",
  },
  {
    name: "the key of a property that waits for its value",
    declare: "let NAME: any;",
    store: (value) => `NAME = (async () => ({ [${value}]: await gate }))();`,
    load: "(open(), await NAME)",
  },
  {
    name: "the key of an assignment that waits for its value",
    declare: "const NAME: any = {};",
    store: (value) => `(async () => { NAME[${value}] = await gate; })();`,
    load: "(open(), await gate, NAME)",
  },
];

const getHold = (place: Place, drawn: string) => `${GATE}${nameHeld(place.declare, "held")}
let phase = 0;
export const hold = (skipped: 0 | 1 | 2) => {
  if (phase !== 0) return;
  phase = 1;
  for (let count = 0; count < skipped; count++) Math.random();
  const drawn = ${drawn};
  ${nameHeld(place.store("drawn"), "held")}
};
`;

const getCompare = (
  place: Place,
  drawn: string,
  compare: string,
) => `let isEqual: boolean | undefined;
export const compare = async () => {
  if (phase !== 1) return;
  phase = 2;
  const later = ${drawn};
  const kept = ${nameHeld(place.load, "held")};
  isEqual = ${compare};
};
`;

const STOPPED = new Set([
  "a Map value",
  "a Map key",
  "a Set element",
  "a WeakMap value",
  "a number object",
  "a request that an async generator queues",
  "the thisArg of a pending Array.fromAsync",
]);
const VALUE_PLACES = [
  ...PLACES.map((place) => ({ ...place, drawn: "Math.random()" })),
  ...PLACES.map((place) => ({ ...place, title: `${place.name}, as text`, drawn: DRAWN_TEXT })),
].map((place) => ({
  title: place.name,
  ...place,
  compare: "kept === later",
  stop: place.name.startsWith("an operand") ? UNREADABLE : UNKNOWN_EQUALITY,
}));

describe.each([
  ...VALUE_PLACES.filter((place) => !STOPPED.has(place.name)),
  ...KEY_PLACES.map((place) => ({
    ...place,
    title: place.name,
    drawn: `"k" + ${DRAWN_TEXT}`,
    compare: "later in kept",
    stop: place.name.endsWith("holds a function") ? UNREADABLE : UNKNOWN_EQUALITY,
  })),
])("numbers a draw in $title", (place) => {
  it("by its position in the state", async () => {
    const result = await checkModel(getHold(place, place.drawn));
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it("apart from a later draw", async () => {
    const result = await checkModel(
      getHold(place, place.drawn) + getCompare(place, place.drawn, place.compare),
    );
    expect(result.message).toContain(place.stop);
  });
});

it.each(VALUE_PLACES.filter((place) => STOPPED.has(place.name)))(
  "stops at a draw in $title",
  async (place) => {
    const result = await checkModel(getHold(place, place.drawn));
    expect(result.message).toContain(UNREADABLE);
  },
);

const COUNT = `let count = 0;
export const bump = () => {
  count = (count + 1) % 3;
};
`;

describe("ends where a call draws a number that the state doesn't keep", () => {
  it.each([
    [
      "an unused draw",
      "const read = () => {\n  const jitter = Math.random();\n  return count;\n};",
    ],
    ["a thrown draw", "const read = () => {\n  throw Math.random();\n};"],
    ["a thrown object", "const read = () => {\n  throw { id: Math.random() };\n};"],
    [
      "an error after a draw",
      'const read = () => {\n  Math.random();\n  throw new RangeError("late");\n};',
    ],
    ["a rejection", "const read = async () => {\n  const id = Math.random();\n  throw { id };\n};"],
    [
      "a rejection after a wait",
      "const read = async () => {\n  await undefined;\n  throw { id: Math.random() };\n};",
    ],
    [
      "a task that draws",
      "const read = () => {\n  queueMicrotask(() => {\n    Math.random();\n  });\n};",
    ],
  ])("%s", async (_name, read) => {
    const result = await checkModel(`${COUNT}export ${read}\n`, { isStrict: false });
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(3);
  });

  it.each([
    ["a program without data", "Math.random();"],
    [
      "a program that reads a draw from an array",
      "const [got] = [Math.random()];\n  return typeof got;",
    ],
  ])("%s", async (_name, body) => {
    const result = await checkModel(`export const run = () => {\n  ${body}\n};\n`, { config: "" });
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(1);
  });
});

describe("counts each state once", () => {
  it.each([
    [
      "where a new draw replaces the last",
      "let id = 0;\nexport const draw = () => {\n  id = Math.random();\n};\n",
      2,
    ],
    [
      "where a step drops a draw",
      "let id: number | undefined = undefined;\nexport const draw = () => {\n  id = Math.random();\n};\nexport const drop = () => {\n  id = undefined;\n};\n",
      2,
    ],
    [
      "where two steps draw in either order",
      "let left: number | undefined = undefined;\nlet right: number | undefined = undefined;\nexport const drawLeft = () => {\n  if (left === undefined) left = Math.random();\n};\nexport const drawRight = () => {\n  if (right === undefined) right = Math.random();\n};\n",
      4,
    ],
    [
      "where a list of draws grows",
      "const ids: number[] = [];\nexport const draw = () => {\n  if (ids.length < 3) ids[ids.length] = Math.random();\n};\n",
      4,
    ],
    [
      "where one text joins two draws",
      `let id = "";\nexport const draw = () => {\n  const later = ${DRAWN_TEXT};\n  id = ${DRAWN_TEXT} + "-" + later;\n};\n`,
      2,
    ],
    [
      "where a step swaps two draws of the load",
      "let left = Math.random();\nlet right = Math.random();\nexport const swap = () => {\n  const last = left;\n  left = right;\n  right = last;\n};\n",
      2,
    ],
    [
      "where the load draws too",
      `const prefix = "k" + ${DRAWN_TEXT};\nlet id = "";\nexport const draw = () => {\n  id = prefix + ${DRAWN_TEXT};\n};\n`,
      2,
    ],
  ])("%s", async (_name, source, distinct) => {
    const result = await checkModel(source);
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(distinct);
  });
});

const PAIR = `let left = 0;
let right = 0;
export const draw = () => {
  Math.random();
  left = Math.random();
  right = RIGHT;
};
export const isEqual = () => left === right;
`;

it("keeps one number for a draw in two places", async () => {
  const result = await checkModel(PAIR.replace("RIGHT", "left"));
  expect(result.message).toBeUndefined();
  expect(result.distinct).toBe(2);
});

it("keeps two draws apart", async () => {
  const result = await checkModel(PAIR.replace("RIGHT", "Math.random()"));
  expect(result.message).toContain(UNKNOWN_EQUALITY);
});

it.each([
  ["TLA.always", 'import { TLA } from "tla";\n', "TLA.always(CHECK);\n"],
  ["TLA.constraint", 'import { TLA } from "tla";\n', "TLA.constraint(CHECK);\n"],
])("never takes a new draw for the one before the step in %s", async (_name, start, check) => {
  const result = await checkModel(
    `${start}let id: number | undefined = undefined;
export const draw = () => {
  id = Math.random();
};
${check.replace("CHECK", "(before: { id: number | undefined }) => before.id === undefined || before.id === id")}`,
  );
  expect(result.message).toContain(UNKNOWN_EQUALITY);
});

it("ends in a model that compares two states", async () => {
  const result = await checkModel(`import { TLA } from "tla";
let id: number | undefined = undefined;
let count = 0;
export const draw = () => {
  id = Math.random();
};
export const add = () => {
  count = (count + 1) % 2;
};
TLA.always((before: { count: number; id: number | undefined }) => before.count === count || before.id === id);
`);
  expect(result.message).toBeUndefined();
  expect(result.distinct).toBe(6);
});

it.each(["fair", "strongFair"])(
  "counts a step that only replaces a draw under TLA.%s",
  async (fairness) => {
    const getPick = (otherwise: string) => `import { TLA } from "tla";
let id: number | undefined = undefined;
let isDone = false;
export const pick = () => {
  if (isDone) return;
  if (Date.now() - Date.now() > -100) isDone = true;
  else ${otherwise};
};
TLA.${fairness}(pick);
export const isEventuallyDone = TLA.eventually(() => isDone);
`;
    const replaced = await checkModel(getPick("id = Math.random()"));
    expect(replaced.status).toBe("liveness-violation");
    const kept = await checkModel(getPick("return"));
    expect(kept.status).toBe("error");
  },
);

it.each(["fair", "strongFair"])(
  "counts a step that only replaces a draw at an early time under TLA.%s",
  async (fairness) => {
    const getPick = (otherwise: string) => `import { TLA } from "tla";
let id: number | undefined = undefined;
let isDone = false;
export const pick = () => {
  if (isDone) return;
  if (Date.now() > 1e12) isDone = true;
  else ${otherwise};
};
TLA.${fairness}(pick);
export const isEventuallyDone = TLA.eventually(() => isDone);
`;
    const replaced = await checkModel(getPick("id = Math.random()"));
    expect(replaced.status).toBe("liveness-violation");
    const kept = await checkModel(getPick("return"));
    expect(kept.status).toBe("success");
  },
);
