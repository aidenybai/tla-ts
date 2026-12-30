import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness } from "./step-engine-harness";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const harness = createStepEngineHarness();
const checkModel = (source: string, isDeadlockChecked = false) =>
  harness.checkModel(
    `import { TLA } from "tla";\n${source}`,
    "differential",
    undefined,
    undefined,
    { config: `CHECK_DEADLOCK ${isDeadlockChecked ? "TRUE" : "FALSE"}` },
  );

const UNSURE = "tla-ts can't tell whether go can always run: it depends on the stored";

interface TimedModel {
  clock?: string;
  store?: string;
  body: string;
  fairness?: string;
  property?: string;
}

const getModel = (model: TimedModel) => {
  const clock = model.clock ?? "Date.now()";
  return `let isStored = false;
let first = 0;
let second = 0;
let runs = 0;
export const store = () => {
  if (isStored) return;
  ${model.store ?? `first = ${clock};\n  second = ${clock};`}
  isStored = true;
};
export const go = () => {
  if (!isStored) return;
  ${model.body}
};
TLA.fair(store);
TLA.${model.fairness ?? "fair"}(go);
${model.property ?? "export const hasRun = TLA.eventually(() => runs === 1)"};
`;
};

const APART = "if (second - first >= 100) runs = 1";

describe("stops where a fair action may need only some of the stored times", () => {
  it.each([
    ["Date.now()", "fair"],
    ["performance.now()", "fair"],
    ["Date.now()", "strongFair"],
  ])("with %s under TLA.%s", async (clock, fairness) => {
    const result = await checkModel(getModel({ clock, fairness, body: APART }));
    expect(result.status).toBe("error");
    expect(result.message).toContain(`${UNSURE} times first and second`);
  });

  it.each([
    ["a time is before a date", "if (first < 1e12) runs = 1", "runs === 1"],
    ["the time to run passes", "if (Date.now() - first < 100) runs = 1", "runs === 1"],
    ["the time to run ends", "if (Date.now() < 1e14) runs = 1", "runs === 1"],
    [
      "the time to run is a window",
      "const now = Date.now(); if (now - first > 100 && now - second < 200) runs = 1",
      "runs === 1",
    ],
    ["the time to run never comes", "if (Date.now() > 4e15) runs = 1", "runs === 1"],
    ["the step itself is fast", "if (Date.now() - Date.now() === 0) runs = 1", "runs === 1"],
    ["the time to run is one moment", "if (Date.now() === first) runs = 1", "runs === 1"],
    [
      "a run writes a time each time and a number only sometimes",
      "if (second - first < 100) return; first = Date.now(); runs = 1",
      "runs === 1",
    ],
  ])("because %s", async (_reason, body, condition) => {
    const property = `export const hasRun = TLA.eventually(() => ${condition})`;
    const result = await checkModel(getModel({ body, property }));
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
  });

  it.each([
    ["at one difference", "isFirst ? second - first < 100 : second - first > 100"],
    ["between two differences", "isFirst ? second - first < 100 : second - first >= 200"],
    ["past two limits", "isFirst ? Date.now() < 1e13 : performance.now() >= 1e13"],
  ])("because no argument lets it run %s", async (_time, test) => {
    const source = getModel({ body: `if (${test}) runs = 1` });
    const result = await checkModel(source.replace("go = ()", "go = (isFirst: boolean)"));
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
  });

  it("because the time to run comes back again and again", async () => {
    const body = "if (Math.floor(Date.now() / 1000) % 2 === 0) runs = 1";
    expect((await checkModel(getModel({ body }))).status).toBe("error");
  });

  it("because a sum of times is below a limit", async () => {
    const store = "first = [1, 2, 3, 4, 5, 6].reduce((sum) => sum + performance.now(), 0);";
    const result = await checkModel(getModel({ store, body: "if (first < 9e12) runs = 1" }));
    expect(result.status).toBe("error");
  });

  it("because a rounded difference is one that the stored times may have", async () => {
    const store = `const start = performance.now();
  const end = performance.now();
  if (end - start > 100) return;
  first = start;
  second = end;`;
    const result = await checkModel(
      getModel({ store, body: "if (second - first < 100) runs = 1" }),
    );
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
  });

  it("because a rounded difference may differ from the one that bounds the stored times", async () => {
    const store = `const start = performance.now();
  const end = performance.now();
  if (!(end < start + 100)) return;
  first = start;
  second = end;`;
    const result = await checkModel(
      getModel({ store, body: "if (second - first < 100) runs = 1" }),
    );
    expect(result.status).toBe("error");
  });

  it("because one of two fair actions needs other times", async () => {
    const result =
      await checkModel(`${getModel({ body: "runs = runs" })}export const other = () => {
  if (isStored && second - first >= 100) runs = 1;
};
TLA.fair(other);
`);
    expect(result.status).not.toBe("success");
  });

  it("because the call that takes every time writes what it had", async () => {
    const source = getModel({
      body: "if (isRepeated) runs = runs; else if (second - first >= 100) runs = 1",
    }).replace("go = ()", "go = (isRepeated: boolean)");
    const result = await checkModel(source);
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
  });

  it("under TLA.leadsTo", async () => {
    const property = "TLA.leadsTo(() => isStored, () => runs === 1)";
    const result = await checkModel(getModel({ body: APART, property }));
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
  });

  it("under TLA.strongFair in one state of a loop through several", async () => {
    const result = await checkModel(`${getModel({
      fairness: "strongFair",
      body: "if (isOpen && second - first >= 100) runs = 1",
    })}let isOpen = false;
export const flip = () => {
  if (isStored && runs === 0) isOpen = !isOpen;
};
TLA.fair(flip);
`);
    expect(result.status).toBe("error");
    expect(result.message).toContain(`${UNSURE} times first and second`);
  });
});

describe("still decides a fair action", () => {
  it("that never runs with the stored times", async () => {
    const store = `const start = Date.now();
  const end = Date.now();
  if (end - start >= 100) return;
  first = start;
  second = end;`;
    const result = await checkModel(getModel({ store, body: APART }));
    expect(result.status).toBe("liveness-violation");
  });

  it.each([
    ["second - first >= 100", "Date.now()", "runs = runs"],
    ["runs === 2", "Date.now()", "if (Date.now() === second) second = Date.now()"],
  ])("that writes what it had unless %s with %s", async (condition, clock, otherwise) => {
    const body = `if (${condition}) runs = 1; else ${otherwise}`;
    const result = await checkModel(getModel({ clock, body }));
    expect(result.status).toBe("liveness-violation");
  });

  it.each([
    [
      "with another argument",
      "if (isFirst) first = first; else if (Date.now() === second) second = Date.now()",
    ],
    ["while time moves on", "second = Date.now()"],
  ])("that never runs %s", async (_way, body) => {
    const source = getModel({ body }).replace("go = ()", "go = (isFirst: boolean)");
    expect((await checkModel(source)).status).toBe("liveness-violation");
  });

  it.each([
    ["one comparison", "runs = second - first >= 100 ? 1 : 2"],
    ["two comparisons", "runs = second - first < 100 ? 1 : second - first > 200 ? 2 : 3"],
    ["a comparison of the clock", "runs = Date.now() < 1e13 ? 1 : 2"],
  ])("that runs whichever way %s goes", async (_way, body) => {
    const property = "export const hasRun = TLA.eventually(() => runs !== 0)";
    const result = await checkModel(getModel({ body, property }));
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it("that runs beside a stored difference below 0", async () => {
    const store = `const start = performance.now();
  first = start;
  second = start - performance.now();`;
    const result = await checkModel(getModel({ store, body: "runs = 1" }));
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it("beside another that replaces a time", async () => {
    const result =
      await checkModel(`${getModel({ body: "first = first" })}export const other = () => {
  if (isStored) second = Date.now();
};
TLA.fair(other);
`);
    expect(result.status).toBe("liveness-violation");
  });

  it.each(["Date.now()", "performance.now()"])("that waits for a later %s", async (clock) => {
    const body = `if (${clock} - second > 100) runs = 1`;
    const result = await checkModel(getModel({ clock, body }));
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it.each(["Date.now()", "performance.now()"])("that treats 0 as no %s", async (clock) => {
    const body = `if (first !== 0 && ${clock} - first < 100) return; runs = 1`;
    const result = await checkModel(getModel({ clock, body }));
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it("that keeps the stored times apart from what it writes", async () => {
    const result = await checkModel(getModel({ body: "if (runs === 0) runs = 1" }));
    expect(result.status).toBe("success");
  });

  it.each(["last = Date.now()", "last = performance.now()"])("that only runs %s", async (write) => {
    const result = await checkModel(`let last = 0;
export const go = () => {
  ${write};
};
TLA.fair(go);
export const isStored = TLA.eventually(() => typeof last === "number");
`);
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });
});

describe("rules out a deadlock", () => {
  it("where one of several actions takes every stored time", async () => {
    const other = "export const other = () => {\n  if (isStored) runs = 1 - runs;\n};\n";
    const unfair = getModel({ body: APART, property: "" }).replace(/TLA\..*\n/g, "");
    expect((await checkModel(unfair, true)).message).toContain(
      `can't rule out a deadlock, because it can't tell whether go can always run: it depends on the stored times first and second`,
    );
    expect((await checkModel(unfair + other, true)).status).toBe("success");
  });

  it.each([
    ["the stored time", ""],
    ["a stored time that is 0", "isFound = last === 0;"],
    ["the stored time and measures a duration", "isFound = Date.now() - last > 5;"],
  ])("where an action replaces %s", async (_time, step) => {
    const result = await checkModel(
      `let last = 1;
let isFound = false;
export const go = () => {
  last = Date.now();
  ${step}
};
`,
      true,
    );
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });
});

describe("runs a fair action again without a trace of it", () => {
  it.each(["1", "4"])("in the counts of -coverage on %s workers", (workers) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `import { TLA } from "tla";\n${getModel({ body: "if (runs === 0) runs = 1" })}`,
    );
    const result = runCli(directory, ["-workers", workers, "-coverage", "1", "model.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout.match(/\|line .*: \d+$/gm)?.map((line) => line.at(-1))).toEqual([
      "3",
      "3",
    ]);
  });

  it("with its own StepEnd after the search made the operators native", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `import { TLA } from "tla";
let isBegun = false;
let isDone = false;
let first = 0;
let second = 0;
let flag = false;
let runs = 0;
export const begin = () => {
  if (isBegun) return;
  first = performance.now();
  isBegun = true;
};
export const finish = () => {
  if (!isBegun || isDone) return;
  second = performance.now();
  isDone = true;
};
export const go = () => {
  if (!isDone || flag) return;
  runs = second - first !== 2 ? 1 : 2;
};
export const other = () => {
  if (isDone && first >= 1) flag = !flag;
};
TLA.fair(begin);
TLA.fair(finish);
TLA.fair(go);
export const hasRun = TLA.eventually(() => runs > 0 || flag);
`,
    );
    const result = runCli(directory, ["-noGenerateSpecTE", "model.ts"]);
    expect(result.stdout + result.stderr).toContain(UNSURE);
    expect(result.status).toBe(75);
  });

  it("and exits with the code of a failed evaluation where it can't tell", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `import { TLA } from "tla";\n${getModel({ body: APART })}`,
    );
    const result = runCli(directory, ["-noGenerateSpecTE", "model.ts"]);
    expect(result.status).toBe(75);
    expect(result.stdout + result.stderr).toContain(UNSURE);
    expect(result.stdout).not.toContain("No error has been found");
  });
});
