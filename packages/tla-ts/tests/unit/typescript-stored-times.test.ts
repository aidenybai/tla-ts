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
let drawn = 0;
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
    ["the clock must go back for another step", "runs = Date.now() < 1e13 ? 1 : 2", "runs !== 0"],
    ["the time to run is one moment", "if (Date.now() === first) runs = 1", "runs === 1"],
    [
      "the program ends the other way",
      "if (second - first < 100) process.exit(); runs = 1",
      "runs === 1",
    ],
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
    ["between two differences", "isFirst ? second - first < 100 : second - first >= 200"],
    ["on two clocks", "isFirst ? Date.now() < 1e13 : performance.now() >= 1e13"],
    ["at every difference of its own reads", "(Date.now() - Date.now() < -5) === isFirst"],
  ])("because no argument lets it run %s", async (_time, test) => {
    const source = getModel({ body: `if (${test}) runs = 1` });
    const result = await checkModel(source.replace("go = ()", "go = (isFirst: boolean)"));
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
  });

  it.each(["Date.now()", "performance.now()"])(
    "because %s may stand still for a fair action that only stores it",
    async (clock) => {
      const model = `let isStored = false;
let start = 0;
let last = 0;
let isLater = false;
export const begin = () => {
  if (isStored) return;
  start = ${clock};
  last = start;
  isStored = true;
};
export const go = () => {
  if (isStored && !isLater) last = ${clock};
};
TLA.fair(begin);
TLA.fair(go);
`;
      const compared = await checkModel(`${model}export const compare = () => {
  if (last > start) isLater = true;
};
TLA.fair(compare);
export const hasPassed = TLA.eventually(() => isLater);
`);
      expect(compared.status).toBe("error");
      expect(compared.message).toContain("can't tell whether compare can always run");
      const read =
        await checkModel(`${model}export const hasPassed = TLA.eventually(() => last > start);
`);
      expect(read.status).toBe("error");
      expect(read.message).toContain("can't tell which way a comparison of times");
    },
  );

  it("because a draw decides whether it runs", async () => {
    const body = "if (second - first >= 100 || Math.random() < 0.5) runs = 1";
    const result = await checkModel(getModel({ body }));
    expect(result.status).toBe("error");
    expect(result.message).toContain("Math.random");
  });

  it("because the time to run comes back again and again", async () => {
    const body = "if (Math.floor(Date.now() / 1000) % 2 === 0) runs = 1";
    expect((await checkModel(getModel({ body }))).status).toBe("error");
  });

  it.each([
    ["is the largest one", "if (Math.max(first, second) === first) runs = 1"],
    ["is the smallest one", "if (Math.min(first, second) < second) runs = 1"],
    ["is sorted", "if ([second, first].sort((left, right) => left - right)[1] === first) runs = 1"],
    ["is rounded", "if (Math.floor(second / 1000) !== Math.floor(first / 1000)) runs = 1"],
    ["becomes text", "if (String(first) < String(second)) runs = 1"],
    ["becomes a key", "seen[first] = 1; runs = seen[second] ?? 0"],
  ])("because a time %s", async (_name, body) => {
    const source = getModel({ body }).replace(
      "let runs = 0;",
      "const seen: Record<number, number> = {};\nlet runs = 0;",
    );
    const result = await checkModel(source);
    expect(result.status).toBe("error");
    expect(result.message).toContain("tla-ts can't");
  });

  it("because a sum of times is below a limit", async () => {
    const store = "first = [1, 2, 3, 4, 5, 6].reduce((sum) => sum + performance.now(), 0);";
    const result = await checkModel(getModel({ store, body: "if (first < 9e12) runs = 1" }));
    expect(result.status).toBe("error");
  });

  it("because a rounded difference is one that the stored times may have", async () => {
    const store = `const start = performance.now();
  const end = performance.now();
  first = start;
  second = end - start > 100 ? start : end;`;
    const result = await checkModel(
      getModel({ store, body: "if (second - first < 100) runs = 1" }),
    );
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
  });

  it("because a rounded difference may differ from the one that bounds the stored times", async () => {
    const store = `const start = performance.now();
  const end = performance.now();
  first = start;
  second = end < start + 100 ? end : start;`;
    const result = await checkModel(
      getModel({ store, body: "if (second - first < 100) runs = 1" }),
    );
    expect(result.status).toBe("error");
    expect(result.message).toContain(UNSURE);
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

const getUnstored = (body: string, property = "TLA.eventually(() => runs === 1)") => `let runs = 0;
export const go = () => {
  ${body}
};
TLA.fair(go);
export const isDone = ${property};
`;

describe("without a stored time", () => {
  it.each([
    ["is over", "if (Date.now() < 1e12) runs = 1"],
    ["may be far away", "if (Date.now() > 4e15) runs = 1"],
    ["ends soon after the start", "if (performance.now() < 5) runs = 1"],
    ["is a window", "const now = Date.now(); if (now > 1e12 && now < 1.1e12) runs = 1"],
    ["needs a slow step", "const start = Date.now(); if (Date.now() - start >= 100) runs = 1"],
    ["needs a fast step", "if (Date.now() - Date.now() === 0) runs = 1"],
    ["ends the other way", "if (Date.now() < 1e12) runs = 1; else process.exit()"],
  ])("stops where the time at which a fair action can run %s", async (_time, body) => {
    const result = await checkModel(getUnstored(body));
    expect(result.status).toBe("error");
    expect(result.message).toContain(
      "tla-ts can't tell whether go can always run: it depends on the time at which it runs",
    );
  });

  it("stops where TLA.leadsTo needs a time that is over", async () => {
    const source = getUnstored("if (Date.now() < 1e12) runs = 1").replace(
      /export const isDone.*/,
      "TLA.leadsTo(() => runs === 0, () => runs === 1);",
    );
    expect((await checkModel(source)).message).toContain("can't tell whether go can always run");
  });

  it("stops where no argument lets a fair action always run", async () => {
    const body = "if (isEarly ? Date.now() < 1e12 : Date.now() > 4e15) runs = 1";
    const result = await checkModel(
      getUnstored(body).replace("go = ()", "go = (isEarly: boolean)"),
    );
    expect(result.message).toContain("can't tell whether go can always run");
  });

  it.each([
    ["can only be later", "if (Date.now() > 1e12) runs = 1", undefined],
    [
      "passes for a stored 0",
      "const now = Date.now(); if (runs === 0 && now - 0 >= 100) runs = 1",
      undefined,
    ],
    [
      "decides what it writes",
      "runs = (runs % 2) + (Date.now() < 1e12 ? 1 : 3)",
      "TLA.eventually(() => runs > 0)",
    ],
  ])("passes where the time at which a fair action runs %s", async (_time, body, property) => {
    const result = await checkModel(getUnstored(body, property));
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it("finds a violation where a fair action that can always run writes something else", async () => {
    const result = await checkModel(getUnstored("if (Date.now() > 1e12) runs = 2"));
    expect(result.status).toBe("liveness-violation");
  });

  it("stops where the last step left needs a time that is over", async () => {
    const step = `let runs = 0;
export const go = () => {
  if (Date.now() < 1e12) runs = 1 - runs;
};
`;
    expect((await checkModel(step, true)).message).toContain(
      "can't rule out a deadlock, because it can't tell whether go can always run: it depends on the time at which it runs",
    );
    const other = "let count = 0;\nexport const other = () => {\n  count = 1 - count;\n};\n";
    expect((await checkModel(step + other, true)).status).toBe("success");
  });

  it.each([
    [["-checkDeadlock"]],
    [["-checkDeadlock", "-dfid", "4"]],
    [["-checkDeadlock", "-workers", "4"]],
  ])("stops the command with %j", (args) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "past.ts"),
      "let runs = 0;\nexport const go = () => {\n  if (Date.now() < 1e12) runs = 1 - runs;\n};\n",
    );
    const result = runCli(directory, ["-noGenerateSpecTE", ...args, "past.ts"]);
    expect(result.status).toBe(75);
    expect(result.stdout + result.stderr).toContain("the time at which it runs");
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
    ["a comparison of the clock", "runs = (runs % 2) + (Date.now() < 1e13 ? 1 : 3)"],
    ["one comparison beside a draw", "runs = second - first >= 100 ? 1 : 2; drawn = Math.random()"],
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

  it("only while the action that takes every time can run", async () => {
    const other = "export const other = () => {\n  if (isStored && drawn < 2) drawn++;\n};\n";
    const unfair = getModel({ body: APART, property: "" }).replace(/TLA\..*\n/g, "");
    expect((await checkModel(unfair + other, true)).message).toContain(
      "can't rule out a deadlock, because it can't tell whether go can always run",
    );
  });

  it("because a step that ends the program compares the stored times", async () => {
    const body = "if (second - first >= 100) process.exit()";
    const unfair = getModel({ body, property: "" }).replace(/TLA\..*\n/g, "");
    expect((await checkModel(unfair, true)).message).toContain(
      "can't rule out a deadlock, because it can't tell whether go can always run",
    );
  });

  it("with a step that ends the program once time has passed", async () => {
    const body = "if (Date.now() - second >= 100) process.exit()";
    const unfair = getModel({ body, property: "" }).replace(/TLA\..*\n/g, "");
    expect((await checkModel(unfair, true)).status).toBe("success");
  });

  it("because an argument that the state offers lets it run only at some times", async () => {
    const result = await checkModel(
      `const names = new Set(["early", "late"]);
let isStored = false;
let first = 0;
let second = 0;
let runs = 0;
export const store = () => {
  if (isStored) return;
  first = Date.now();
  second = Date.now();
  isStored = true;
};
export const go = (name: string) => {
  if (!names.has(name)) return;
  if (!isStored) return;
  if (name === "early" ? second - first < 100 : second - first >= 200) runs = 1 - runs;
};
`,
      true,
    );
    expect(result.status).toBe("error");
    expect(result.message).toContain("can't rule out a deadlock");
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
