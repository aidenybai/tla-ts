import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";

const START = `globalThis.performance = { now: () => 0 };
const { unstable_scheduleCallback: schedule } = require("scheduler");
const first = schedule(3, () => {});
const second = schedule(3, () => {});
`;
const STOP =
  "tla-ts can't use the number that React's scheduler gives a task, as the check numbers the tasks again after each step";

const MODEL = `import "./clock.ts";
import { TLA } from "tla";
import { unstable_scheduleCallback as schedule } from "scheduler";
let runs = 0;
let last = 0;
export const run = () => {
  if (runs === 2) return;
  runs++;
  last = schedule(3, () => {}).id;
};
`;
const FILES: [string, string][] = [
  [
    "clock.ts",
    "(globalThis as { performance: unknown }).performance = { now: () => 0 };\nexport {};\n",
  ],
  [
    "scheduler.d.ts",
    'declare module "scheduler" {\n  export const unstable_scheduleCallback: (priority: number, callback: () => void) => { id: number };\n}\n',
  ],
  [
    "Last.tla",
    "---- MODULE Last ----\nEXTENDS Integers\nVARIABLE last\nInit == last = 0\nNext == last' \\in 1..5\nSpec == Init /\\ [][Next]_last\n====\n",
  ],
];

describe("the number that React's scheduler gives a task", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-task-number-"));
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
  });
  beforeAll(() => {
    symlinkSync(join(import.meta.dirname, "../.."), join(directory, "node_modules/tla"));
    for (const [name, text] of FILES) writeFileSync(join(directory, name), text);
  });
  afterAll(() => rmSync(directory, { recursive: true }));

  const runProgram = (source: string, folder = ".") => {
    const program = join(folder, "program.cjs");
    writeFileSync(join(directory, program), START + source);
    const environment = { ...process.env, NODE_ENV: "production" };
    const node = spawnSync(process.execPath, [program], {
      cwd: directory,
      env: environment,
    });
    const cli = spawnSync(process.execPath, [DIST_CLI, program], {
      cwd: directory,
      encoding: "utf8",
      env: environment,
    });
    const output = cli.stdout + cli.stderr;
    return {
      node: node.status,
      tla: cli.status,
      stop: /^"(tla-ts can't[^"]*)"$/m.exec(output)?.[1],
      thrown: /Error: ([a-g]{7})\b/.exec(output)?.[1],
    };
  };

  const checkModel = (check: string, options: string[] = []) => {
    writeFileSync(join(directory, "model.ts"), MODEL + check);
    const cli = spawnSync(
      process.execPath,
      [DIST_CLI, "-noGenerateSpecTE", ...options, "model.ts"],
      {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "production" },
      },
    );
    return { status: cli.status, output: cli.stdout + cli.stderr };
  };

  it("names the task in a trace", () => {
    const result = checkModel("export const holds = () => runs < 2;\n");
    expect(result.status).toBe(12);
    expect(result.output.match(/^\/\\ last = .*$/gm)).toEqual([
      "/\\ last = 0",
      `/\\ last = "task 1 of React's scheduler"`,
      `/\\ last = "task 1 of React's scheduler"`,
    ]);
  });

  it("stops a refinement that reads it", () => {
    const result = checkModel(
      'export const refines = TLA.refines("./Last.tla", () => ({ last }));\n',
    );
    expect(result.status).toBe(75);
    expect(result.output).toContain(STOP);
  });

  it("says that a recorded trace can't be compared with it", () => {
    writeFileSync(join(directory, "trace.ndjson"), '{"last":0}\n{"last":1}\n');
    const result = checkModel("", ["--trace", "trace.ndjson"]);
    expect(result.status).toBe(15);
    expect(result.output).toContain(
      "(tla-ts can't compare the number that React's scheduler gives a task)",
    );
  });

  it("stops a TLA.view of a suspended function that holds it", () => {
    const result = checkModel(`const waiting = (function* (): Generator<number> {
  const held = schedule(3, () => {}).id;
  yield 0;
  yield held;
})();
waiting.next();
export const shown = TLA.view(() => waiting);
`);
    expect(result.status).toBe(75);
    expect(result.output).toContain(STOP);
  });

  it("names it where a function throws it", () => {
    const result = checkModel(
      "export const read = (choice: 1 | 2): number => {\n  if (choice === 2) throw schedule(3, () => {}).id;\n  return choice;\n};\n",
      ["-strictThrows"],
    );
    expect(result.status).toBe(10);
    expect(result.output).toContain("the number that React's scheduler gives a task");
    expect(result.output).not.toContain("tla-ts can't");
  });

  it("stops a timer that waits for it", () => {
    expect(runProgram("setTimeout(() => {}, first.id);")).toEqual({
      node: 0,
      tla: 75,
      stop: "tla-ts can't run a timer of a delay, which Node's clock times",
    });
  });

  it("runs tasks due at the same time in the order of their numbers", () => {
    const source = `let order = "";
for (const name of "abcdefg") schedule(3, () => { order += name; if (name === "g" && order !== "ORDER") throw new Error(order); });
`;
    expect(runProgram(source.replace("ORDER", "abcdefg"))).toEqual({
      node: 0,
      tla: 0,
      stop: undefined,
    });
    expect(runProgram(source.replace("ORDER", "gfedcba"))).toEqual({
      node: 1,
      tla: 1,
      stop: undefined,
      thrown: "abcdefg",
    });
  });

  it("compares two numbers, and a number with one below the first", () => {
    expect(
      runProgram(`const copy = structuredClone({ ...second, callback: null });
const held = [
  first.id < second.id, second.id > first.id, first.id <= first.id, second.id >= first.id,
  first.id !== second.id, copy.id === second.id, copy.id == second.id, !(second.id < first.id),
  first.id > 0, !(first.id <= 0), first.id !== 0, 0 < first.id, first.id !== undefined, first.id != null,
  first.id !== "1", !(first.id < NaN), typeof first.id === "number",
];
if (held.includes(false)) throw new Error(String(held));
`),
    ).toEqual({ node: 0, tla: 0, stop: undefined });
  });

  const writeScheduler = (replaced: [string, string][]) => {
    const own = join(directory, "own/node_modules/scheduler");
    mkdirSync(own, { recursive: true });
    const path = join(directory, "node_modules/scheduler/cjs/scheduler.production.js");
    const source = replaced.reduce(
      (text, pair) => {
        expect(text).toContain(pair[0]);
        return text.replaceAll(...pair);
      },
      readFileSync(path, "utf8"),
    );
    writeFileSync(join(own, "index.js"), source);
  };

  it("finds the counter of a scheduler whose names are shorter", () => {
    writeScheduler([["taskIdCounter", "u"]]);
    expect(runProgram("if (first.id === 3) throw new Error();", "own")).toEqual({
      node: 0,
      tla: 75,
      stop: STOP,
    });
  });

  it("leaves the numbers of a scheduler that reads them for its profile", () => {
    writeScheduler([
      ["currentTask.callback = null;", "currentTask.callback = null; state[1] = currentTask.id;"],
      ["taskIdCounter = 1,", "taskIdCounter = 1, state = new Int32Array(2),"],
    ]);
    expect(runProgram("if (first.id !== 1) throw new Error();", "own")).toEqual({
      node: 0,
      tla: 0,
      stop: undefined,
    });
  });

  it.each([
    ["compares it with a larger number", "if (first.id === 3) throw new Error();"],
    ["orders it against a larger number", "if (first.id > 1) throw new Error();"],
    ["adds to it", "if (first.id + 1 > second.id) throw new Error();"],
    ["subtracts two", "if (second.id - first.id > 1) throw new Error();"],
    ["increments it", "first.id++;"],
    ["writes it in a text", "if (`${first.id}` === '3') throw new Error();"],
    ["writes it as JSON", "if (JSON.stringify([first.id]) === '[3]') throw new Error();"],
    ["looks it up in a map", "if (new Map([[3, true]]).has(first.id)) throw new Error();"],
    ["finds it in a list", "if ([3].includes(first.id)) throw new Error();"],
    ["reads a property with it", "if ([0, 0, 0, 1][first.id]) throw new Error();"],
    ["passes it to Math.max", "if (Math.max(first.id, 0) === 3) throw new Error();"],
    ["compares it with a time", "if (first.id > Date.now()) throw new Error();"],
  ])("stops a program that %s", (_title, source) => {
    expect(runProgram(source)).toEqual({ node: 0, tla: 75, stop: STOP });
  });
});
