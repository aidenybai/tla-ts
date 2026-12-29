import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { GATE, LATE_PLACES, nameHeld, type Place, PLACES } from "./held-places";
import { createStepEngineHarness } from "./step-engine-harness";

const START = `import "./clock.ts";
import { TLA } from "tla";
import { unstable_scheduleCallback as schedule } from "scheduler";
const getNumber = () => schedule(3, () => {}).id;
`;
const STOP = "tla-ts can't use the number that React's scheduler gives a task";
const STOPPED = new Set([
  "a Map key",
  "a Set element",
  "an operand of a paused generator",
  "an operand of a suspended async function",
]);
const getHold = (place: Place) => `${GATE}${nameHeld(place.declare, "held")}
const unrelated = { count: 0 };
let phase = 0;
let isEarlier: boolean | undefined = undefined;
export const hold = (skipped: 0 | 1 | 2) => {
  if (phase !== 0) return;
  phase = 1;
  for (let count = 0; count < skipped; count++) getNumber();
  const number = getNumber();
  ${nameHeld(place.store("number"), "held")}
};
export const writeUnrelated = () => {
  if (phase !== 1) return;
  phase = 2;
  unrelated.count = 1;
};
export const compare = async () => {
  if (phase !== 2) return;
  phase = 3;
  const later = getNumber();
  const kept = ${nameHeld(place.load, "held")};
  isEarlier = kept < later;
};
export const isInOrder = () => isEarlier !== false;
`;

describe("a model whose steps schedule tasks", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-task-steps-"));
  const harness = createStepEngineHarness();
  const checkModel = (source: string, change?: [string, string]) =>
    harness.checkModel(START + source, "differential", join(directory, "model.ts"), change, {
      config: "CHECK_DEADLOCK FALSE",
    });
  beforeAll(() => {
    mkdirSync(join(directory, "node_modules"));
    symlinkSync(
      dirname(
        createRequire(createRequire(import.meta.url).resolve("react-dom/client")).resolve(
          "scheduler/package.json",
        ),
      ),
      join(directory, "node_modules/scheduler"),
    );
    symlinkSync(join(import.meta.dirname, "../.."), join(directory, "node_modules/tla"));
    writeFileSync(
      join(directory, "clock.ts"),
      "(globalThis as { performance: unknown }).performance = { now: () => 0 };\nexport {};\n",
    );
  });
  afterAll(() => rmSync(directory, { recursive: true }));

  it.each([...PLACES, ...LATE_PLACES].filter((place) => !STOPPED.has(place.name)))(
    "numbers a task in $name again",
    async (place) => {
      const result = await checkModel(getHold(place));
      expect(result.message).toBeUndefined();
      expect(result.distinct).toBe(4);
    },
  );

  it.each(PLACES.filter((place) => STOPPED.has(place.name)))(
    "stops where a model reads a task to store it as $name",
    async (place) => {
      const result = await checkModel(getHold(place));
      expect(result.message).toContain(STOP);
    },
  );

  it.each([
    [
      "a paused generator",
      "held = (function* (): any { isEarlier = number < (yield 0, later); })();\n  held.next();",
      "held.next();",
    ],
    [
      "a suspended async function",
      "held = (async () => { isEarlier = number < (await gate, later); })();",
      "open();\n  await held;",
    ],
  ])("numbers a task that %s compares again", async (_name, store, resume) => {
    const result = await checkModel(`${GATE}let held: any;
let phase = 0;
let later = 0;
let isEarlier: boolean | undefined = undefined;
export const hold = (skipped: 0 | 1 | 2) => {
  if (phase !== 0) return;
  phase = 1;
  for (let count = 0; count < skipped; count++) getNumber();
  const number = getNumber();
  ${store}
};
export const compare = async () => {
  if (phase !== 1) return;
  phase = 2;
  later = getNumber();
  ${resume}
};
export const isInOrder = () => isEarlier !== false;
export const isCompared = () => phase !== 2 || isEarlier === true;
`);
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(3);
  });

  it("ends where each step schedules a task", async () => {
    const result = await checkModel(
      "getNumber();\nlet isOn = false;\nexport const run = () => {\n  getNumber();\n  isOn = !isOn;\n};\n",
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it("keeps the order of three held tasks", async () => {
    const result = await checkModel(`let held = [getNumber(), getNumber(), getNumber()];
export const replace = (index: 0 | 1 | 2) => {
  held = [...held.filter((_number, other) => other !== index), getNumber()];
};
export const isInOrder = () => held[0] < held[1] && held[1] < held[2];
`);
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(1);
  });

  it("tells a copied number from a later one", async () => {
    const result = await checkModel(`let held = getNumber();
const copied = held;
export const replace = () => {
  held = getNumber();
};
export const isInOrder = () => copied <= held;
export const isReplaced = () => copied === held;
`);
    expect(result.status).toBe("invariant-violation");
    expect(result.distinct).toBe(2);
  });

  it("never takes a later task for the one before the step", async () => {
    const result = await checkModel(`let held = 0;
export const replace = () => {
  held = getNumber();
};
TLA.always((before: { held: number }) => before.held === 0 || before.held === held);
`);
    expect(result.status).toBe("liveness-violation");
    expect(result.trace).toHaveLength(3);
  });

  it("ends where a check of the state before sees a list that replaces its oldest task", async () => {
    const result = await checkModel(`let held = [getNumber(), getNumber()];
export const replace = () => {
  held = [held[1], getNumber()];
};
TLA.always((before: { held: number[] }) => before.held[1] === held[0] && before.held[0] !== held[1]);
`);
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(3);
  });

  it("runs tasks due at the same time in their order in a model that compares two states", async () => {
    const result = await checkModel(`let order = "";
let turns = 0;
export const run = () => {
  if (turns === 2) return;
  turns++;
  order = "";
  for (const name of ["a", "b", "c"]) schedule(3, () => { order += name; });
};
export const isInOrder = () => order === "" || order === "abc";
export const isEmpty = () => turns === 0 || order !== "";
TLA.always((before: { turns: number }) => before.turns <= turns);
`);
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(3);
  });

  it("stops at the order of two tasks in a model that compares two states", async () => {
    const result = await checkModel(`let held = getNumber();
export const replace = () => {
  held = getNumber();
};
TLA.always((before: { held: number }) => before.held <= held);
`);
    expect(result.message).toContain(STOP);
  });

  it("counts a fair step that only schedules a task again", async () => {
    const getPick = (otherwise: string) => `let held = getNumber();
let isDone = false;
export const pick = () => {
  if (isDone) return;
  if (Date.now() - Date.now() > -100) isDone = true;
  else ${otherwise};
};
TLA.fair(pick);
export const isEventuallyDone = TLA.eventually(() => isDone);
`;
    const replaced = await checkModel(getPick("held = getNumber()"));
    expect(replaced.status).toBe("liveness-violation");
    expect(replaced.distinct).toBe(4);
    const kept = await checkModel(getPick("return"));
    expect(kept.status).toBe("success");
    expect(kept.distinct).toBe(2);
  });

  it("numbers a task again that a module throws", async () => {
    writeFileSync(
      join(directory, "thrown.ts"),
      `import { unstable_scheduleCallback as schedule } from "scheduler";
throw schedule(3, () => {}).id;
`,
    );
    const result = await checkModel(`let phase = 0;
let isEarlier: boolean | undefined = undefined;
export const hold = async (skipped: 0 | 1 | 2) => {
  if (phase !== 0) return;
  phase = 1;
  for (let count = 0; count < skipped; count++) getNumber();
  await import("./thrown.ts").catch(() => {});
};
export const compare = async () => {
  if (phase !== 1) return;
  phase = 2;
  const later = getNumber();
  await import("./thrown.ts").catch((error: number) => {
    isEarlier = error < later;
  });
};
export const isInOrder = () => isEarlier !== false;
`);
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(3);
  });

  it("numbers a task again in a model that also loads zlib's streams", async () => {
    const result = await checkModel(`import { createDeflate } from "node:zlib";
export const kind = typeof createDeflate;
${getHold(PLACES[0])}`);
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(4);
  });

  it("numbers a task again that an object takes after the state's canonical form", async () => {
    const end =
      "RandomStepEnd(CanonicalState([WithoutMatch(s) EXCEPT !.written = FALSE, !.writeMark = [objects |-> 0, environments |-> 0]]), FALSE)";
    const result = await checkModel(
      "const date = new Date(0);\nlet isOn = false;\nexport const run = () => {\n  isOn = !isOn;\n};\n",
      [
        end,
        `LET ended == ${end}
    at == CHOOSE i \\in 1..ended.objs.size : HeapGet(ended.objs, i).class = "date"
  IN [ended EXCEPT !.objs = HeapSet(@, at, [HeapGet(@, at) EXCEPT !.slots.data = TaskNumber(9)])]`,
      ],
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it("stops at a number that the check would change", async () => {
    const result = await checkModel(
      "let isThird = false;\nexport const run = () => {\n  isThird = getNumber() === 3;\n};\n",
    );
    expect(result.message).toContain(STOP);
  });
});
