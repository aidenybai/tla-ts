import ts from "@typescript/typescript6";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, getExit, runCli, runNode, writeCallers } from "./typescript-cli-harness";
import { DIST_CLI } from "./cli-harness";

describe("the CLI with TypeScript files", () => {
  it("loads the compiler once with require in the checking worker", () => {
    const directory = copyFixtures("passing");
    const hook = `import { registerHooks } from "node:module";
import { isMainThread } from "node:worker_threads";
registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier === "@typescript/typescript6") {
      const mode = [...context.conditions].includes("require") ? "require" : "import";
      console.error(isMainThread ? "main" : "worker", mode);
    }
    return next(specifier, context);
  },
});`;
    const result = spawnSync(
      process.execPath,
      ["--import", `data:text/javascript,${encodeURIComponent(hook)}`, DIST_CLI, "counter.ts"],
      { cwd: directory, encoding: "utf8" },
    );
    expect(getExit(result)).toEqual([0, "worker require\n"]);
    expect(result.stdout).toContain("4 distinct states found");
  });

  describe("stops a check that runs out of the heap that Node gives it", () => {
    const getScript = (count: number) =>
      `const values = Array.from({ length: ${count} }, (_value, index) => ({ index }));\nif (values.length !== ${count}) throw new RangeError("length " + values.length);\n`;
    const runLimited = (directory: string, file: string) =>
      spawnSync(process.execPath, ["--max-old-space-size=100", DIST_CLI, file], {
        cwd: directory,
        encoding: "utf8",
      });

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(10));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      expect(getExit(runLimited(directory, "values.mjs"))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(80_000));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      const result = runLimited(directory, "values.mjs");
      expect(result.status).toBe(255);
      expect(result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n$/,
      );
    });

    it("keeps the files a shared group checked before it ran out of the heap", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "small.mjs"), getScript(10));
      writeFileSync(join(directory, "large.mjs"), getScript(80_000));
      writeFileSync(join(directory, "late.mjs"), getScript(10));
      const result = spawnSync(
        process.execPath,
        ["--max-old-space-size=100", DIST_CLI, "-shared", "small.mjs", "large.mjs", "late.mjs"],
        { cwd: directory, encoding: "utf8" },
      );
      expect(result.status).toBe(255);
      expect(result.stdout.match(/^(Checking|tla-ts checks) .*$/gm)).toEqual([
        "Checking small.mjs",
        "tla-ts checks large.mjs alone [heap-split]: its group ran out of Node's heap",
        "Checking large.mjs",
        "Checking late.mjs",
      ]);
      expect(result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n$/,
      );
    });
  });

  describe("goes on after a file that runs out of the heap in a run of several files", () => {
    const LARGE = 80_000;
    const HEAP_STOP =
      /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n$/;
    const FILES = {
      "small.ts": "export const half = (value: 0 | 2): number => value / 2;\n",
      "large.mjs": `const values = Array.from({ length: ${LARGE} }, (_value, index) => ({ index }));\nif (values.length !== ${LARGE}) throw new RangeError("length");\n`,
      "fill.ts": `export const fill = (size: 1 | ${LARGE}): number => {\n  const rows: { index: number }[] = [];\n  for (let index = 0; index < size; index += 1) rows.push({ index });\n  return rows.length;\n};\nexport const double = (value: 0 | 1): number => value * 2;\n`,
      "bad.ts":
        "let count = 0;\nexport const add = () => { if (count < 3) count++; };\nexport const isSmall = () => count < 2;\n",
    };
    const runFiles = (names: string[], flags: string[] = []) => {
      const directory = copyFixtures("passing");
      for (const [name, text] of Object.entries(FILES)) writeFileSync(join(directory, name), text);
      return spawnSync(
        process.execPath,
        ["--max-old-space-size=100", ...flags, DIST_CLI, "-noGenerateSpecTE", ...names],
        { cwd: directory, encoding: "utf8" },
      );
    };
    const getHeadings = (stdout: string) =>
      stdout.match(/^(Checking |tla-ts calls no |Model checking completed|Error: Inv).*$/gm);

    it("agrees with Node on what the files do", () => {
      const directory = copyFixtures("passing");
      for (const [name, text] of Object.entries(FILES)) writeFileSync(join(directory, name), text);
      const program = `await import("./large.mjs"); const { fill, double } = await import("./fill.ts"); const { add, isSmall } = await import("./bad.ts"); add(); add(); console.log(fill(1), fill(${LARGE}), double(1), isSmall());`;
      const node = spawnSync(process.execPath, ["--input-type=module", "-e", program], {
        cwd: directory,
        encoding: "utf8",
      });
      expect(node.stdout).toBe(`1 ${LARGE} 2 false\n`);
    });

    it("checks the later files after it stops at one", () => {
      const result = runFiles(["small.ts", "large.mjs", "bad.ts"]);
      expect(getHeadings(result.stdout)).toEqual([
        "Checking small.ts",
        "Model checking completed. No error has been found.",
        "Checking large.mjs",
        "Checking bad.ts",
        "Error: Invariant isSmall is violated.",
      ]);
      expect(result.stderr).toMatch(HEAP_STOP);
      expect(result.status).toBe(255);
    });

    it("exits with the code of the first file that fails", () => {
      const result = runFiles(["bad.ts", "large.mjs", "small.ts"]);
      expect(getHeadings(result.stdout)).toEqual([
        "Checking bad.ts",
        "Error: Invariant isSmall is violated.",
        "Checking large.mjs",
        "Checking small.ts",
        "Model checking completed. No error has been found.",
      ]);
      expect(result.stderr).toMatch(HEAP_STOP);
      expect(result.status).toBe(12);
    });

    it.each([
      ["first", ["fill.ts", "small.ts"]],
      ["last", ["small.ts", "fill.ts"]],
    ])("leaves out only the function that fills the heap in the %s file", (_place, names) => {
      const result = runFiles(names);
      expect(getHeadings(result.stdout)).toEqual(
        names.flatMap((name) => [
          `Checking ${name}`,
          ...(name === "fill.ts"
            ? [
                expect.stringMatching(
                  /^tla-ts calls no fill: its check ran out of Node's default heap/,
                ),
              ]
            : []),
          "Model checking completed. No error has been found.",
        ]),
      );
      expect(result.stdout).toContain("tla-ts checks 1 of the 2 functions that fill.ts exports");
      expect(getExit(result)).toEqual([0, ""]);
    });

    it("checks a file again in a new heap when the earlier files' heap was full", () => {
      const fillOnce = `import fs from "node:fs";
import { isMainThread } from "node:worker_threads";
const read = fs.readFileSync;
if (!isMainThread) {
  fs.readFileSync = (path, ...rest) => {
    if (String(path).endsWith("bad.ts") && !fs.existsSync("filled")) {
      fs.writeFileSync("filled", "");
      const rows = [];
      for (let index = 0; ; index += 1) rows.push({ index });
    }
    return read(path, ...rest);
  };
}
`;
      const result = runFiles(
        ["small.ts", "bad.ts"],
        [`--import=data:text/javascript,${encodeURIComponent(fillOnce)}`],
      );
      expect(getHeadings(result.stdout)).toEqual([
        "Checking small.ts",
        "Model checking completed. No error has been found.",
        "Checking bad.ts",
        "Error: Invariant isSmall is violated.",
      ]);
      expect(getExit(result)).toEqual([12, ""]);
    });
  });

  describe("keeps checking a shared run's files after a check aborts Node on the heap", () => {
    const GROWS_SET =
      'import { isMainThread } from "node:worker_threads";\nimport fs from "node:fs";\nconst read = fs.readFileSync;\nif (!isMainThread) {\n  fs.readFileSync = (path, ...rest) => {\n    if (String(path).endsWith("grows.mjs")) {\n      const grown = new Set();\n      for (let index = 0; ; index += 1) grown.add({ index });\n    }\n    return read(path, ...rest);\n  };\n}\n';
    const runShared = (late: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "grows-set.mjs"), GROWS_SET);
      writeFileSync(join(directory, "small.mjs"), 'console.log("small");\n');
      writeFileSync(join(directory, "grows.mjs"), 'console.log("grows");\n');
      writeFileSync(join(directory, "late.mjs"), late);
      return {
        node: runNode(directory, "late.mjs"),
        result: spawnSync(
          process.execPath,
          [
            "--max-old-space-size=200",
            "--import=./grows-set.mjs",
            DIST_CLI,
            "-shared",
            "small.mjs",
            "grows.mjs",
            "late.mjs",
          ],
          { cwd: directory, encoding: "utf8" },
        ),
      };
    };

    it("agrees with Node", () => {
      const run = runShared('console.log("late");\n');
      expect(run.node.status).toBe(0);
      expect(run.result.status).toBe(255);
      expect(
        run.result.stdout.match(/^(Checking |tla-ts checks |Model checking completed).*$/gm),
      ).toEqual([
        "Checking small.mjs",
        "Model checking completed. No error has been found.",
        "tla-ts checks grows.mjs alone [heap-split]: its group ran out of Node's heap",
        "Checking grows.mjs",
        "Checking late.mjs",
        "Model checking completed. No error has been found.",
      ]);
      expect(run.result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n$/,
      );
    });

    it("rejects another result", () => {
      const run = runShared('throw new RangeError("late");\n');
      expect(run.node.status).toBe(1);
      expect(run.result.status).toBe(255);
      expect(run.result.stdout).toContain("Checking late.mjs");
      expect(run.result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n[^]*RangeError: late/,
      );
    });
  });

  describe.each([
    ["a declaration", "export default function(value: 0 | 1) { BODY }"],
    ["an arrow", "export default (value: 0 | 1) => { BODY };"],
    ["a function expression", "export default (function(value: 0 | 1) { BODY });"],
  ])("checks an anonymous default export written as %s", (_value, declaration) => {
    it.each([1, 2])("agrees with Node for a throw on input %s", (thrown) => {
      const directory = copyFixtures("passing");
      const source = declaration.replace(
        "BODY",
        `if (value === ${thrown}) throw new Error("input"); return value + 1;`,
      );
      writeFileSync(join(directory, "model.ts"), source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); console.log(JSON.stringify([0, 1].map((value) => { try { return model.default(value); } catch (error) { return error.message; } })));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      expect(node.stdout.trim()).toBe(thrown === 1 ? '[1,"input"]' : "[1,2]");
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.status).toBe(thrown === 1 ? 10 : 0);
      expect(result.stdout).toContain(
        thrown === 1 ? "default throws: input" : "No error has been found",
      );
      expect(result.stdout).not.toContain("can't check any export");
    });
  });

  it.each([1, 2])(
    "explores the states an anonymous default export changes, bounded by %s",
    (most) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `let count = 0;\nexport default function() { if (count < 2) count++; }\nexport const isBounded = () => count <= ${most};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); model.default(); model.default(); console.log(model.isBounded());`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      expect(node.stdout.trim()).toBe(String(most === 2));
      const result = runCli(directory, ["model.ts"]);
      expect(result.status).toBe(most === 2 ? 0 : 12);
      expect(result.stdout).toContain(
        most === 2 ? "3 distinct states found" : "isBounded is violated",
      );
      expect(runCli(directory, ["-checkDeadlock", "model.ts"]).status).toBe(most === 2 ? 11 : 12);
    },
  );

  it.each([
    ["a named function", "export default function step() { STEP }", "default"],
    ["an anonymous class", "export default class {}\nexport function step() { STEP }", "step"],
    ["a named class", "export default class Box {}\nexport function step() { STEP }", "step"],
    ["an arrow's name", "const step = () => { STEP };\nexport default step;", "default"],
    ["a function's name", "function step() { STEP }\nexport default step;", "default"],
  ])(
    "explores the states of a module whose default export is %s",
    (_value, declaration, called) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `let count = 0;\n${declaration.replace("STEP", "if (count < 2) count++;")}\nexport const isBounded = () => count <= 1;\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); model.${called}(); model.${called}(); console.log(model.isBounded());`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      expect(node.stdout.trim()).toBe("false");
      const result = runCli(directory, ["model.ts"]);
      expect(result.status).toBe(12);
      expect(result.stdout).toContain("isBounded is violated");
    },
  );

  it("runs -dfid with one worker on a large program unless -workers says otherwise", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "large.ts"),
      `import { EventEmitter } from "node:events";
const emitter = new EventEmitter();
let count = 0;
emitter.on("add", () => { count++; });
export const add = (): void => { if (count < 2) emitter.emit("add"); };
export const isSmall = (): boolean => count < 3;
`,
    );
    const checked = runCli(directory, ["-dfid", "5", "large.ts"]);
    expect(checked.stdout).toContain("with 1 worker on");
    expect(checked.stdout).toContain("6 states generated, 3 distinct states found.");
    expect(checked.status).toBe(0);
    const refused = runCli(directory, ["-dfid", "5", "-workers", "4", "large.ts"]);
    expect(refused.stdout).toContain(
      "Error: Depth-First Iterative Deepening mode does not support multiple workers",
    );
    expect(refused.status).toBe(255);
  });

  it("keeps an anonymous default function's name when its module imports itself", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      'import call from "./model.ts";\nexport default function(value: 0 | 1) { if (call.name !== "default") throw new Error(call.name); return value; }\n',
    );
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); model.default(0); model.default(1);`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(node.status).toBe(0);
    const result = runCli(directory, ["-strictThrows", "model.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found");
  });

  describe("checks a model whose checks match a RegExp", () => {
    // Whether Node, renaming to "bb" after each check, finds isShort false.
    const isViolatedInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)});\nconsole.log([model.isShort(), (model.rename("bb"), model.isShort())].includes(false));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim() === "true";

    it.each([
      ["/^.$/", "Error: Invariant isShort is violated."],
      ["/^.{1,2}$/", "No error has been found"],
    ])("agrees with Node where isShort matches %s", (pattern, outcome) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `let name = "a";\nexport const rename = (next: "a" | "bb") => {\n  name = next;\n};\nexport const isShort = () => ${pattern}.test(name);\n`,
      );
      expect(isViolatedInNode(directory)).toBe(outcome.startsWith("Error"));
      expect(runCli(directory, ["model.ts"]).stdout).toContain(outcome);
    });

    // A step reads what the check's match wrote in Node, which the model's state leaves out.
    it.each([
      ["RegExp.$1"],
      ['RegExp["$" + 1]'],
      ['Object.getOwnPropertyDescriptor(RegExp, "lastMatch")?.get?.call(RegExp)'],
    ])("stops where a step reads %s that a check's match wrote", (read) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `let name = "a";\nexport const rename = (next: "a" | "bb") => {\n  name = String(${read}) + next;\n};\nexport const isShort = () => /(a)/.test("a") && name.length < 3;\n`,
      );
      expect(isViolatedInNode(directory)).toBe(true);
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout).not.toContain("No error has been found");
      expect(result.stdout).toContain(
        "tla-ts can't read or set a legacy static property of RegExp in a model",
      );
    });
  });

  it.each([
    ["an action", "export const start = () => { timer = setInterval(tick, 100); };"],
    ["its module", "timer = setInterval(tick, 100);"],
  ])(
    "stops where %s starts an interval, since actions may run between its ticks",
    (_name, start) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `let count = 0;\nlet timer: ReturnType<typeof setInterval> | undefined;\nconst tick = () => { count = 1; };\n${start}\nexport const stop = () => { clearInterval(timer); };\nexport const isFine = () => count < 2;\n`,
      );
      const result = runCli(directory, ["model.ts"]);
      expect([result.status, result.stdout]).toEqual([
        75,
        expect.stringContaining(
          "tla-ts can't run setInterval in a model yet, since other actions may run between its ticks",
        ),
      ]);
    },
  );

  describe("builds a parameter's values by passing what a constructor returns through a function that unwraps it", () => {
    const BOX =
      "export interface Box<A> {\n  readonly value: A;\n}\nexport const of = <A,>(value: A): Box<A> => ({ value });\nexport const run = <A,>(box: Box<A>): A => box.value;\n";
    const getModel = (bound: number) =>
      `import * as Box from "./box.ts";\nexport interface Counter {\n  count: number;\n  bump(): void;\n}\nexport const makeCounter = (start: 0 | 1): Box.Box<Counter> =>\n  Box.of({ count: start, bump() {} });\nlet total = 0;\nexport const set = (counter: Counter) => {\n  total = counter.count;\n};\nexport const isSmall = () => total < ${bound};\n`;
    const getRun = (bound: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), BOX);
      writeFileSync(join(directory, "counter.ts"), getModel(bound));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const Box = await import(${JSON.stringify(pathToFileURL(join(directory, "box.ts")).href)});\nconst model = await import(${JSON.stringify(pathToFileURL(join(directory, "counter.ts")).href)});\nconsole.log([0, 1].some((start) => (model.set(Box.run(model.makeCounter(start))), !model.isSmall())));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
      return { node, cli: runCli(directory, ["counter.ts"]) };
    };

    it("agrees with Node", () => {
      const result = getRun(2);
      expect(result.node).toBe("false");
      expect(result.cli.stdout).toContain(
        "tla-ts calls set with Counter := Box.run(makeCounter(start))\n",
      );
      expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const result = getRun(1);
      expect(result.node).toBe("true");
      expect(result.cli.stdout).toContain("Error: Invariant isSmall is violated.");
    });

    it("takes a constructor that returns the type itself where one exists", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), BOX);
      writeFileSync(
        join(directory, "counter.ts"),
        `${getModel(2)}export const newCounter = (start: 0): Counter => ({ count: start, bump() {} });\n`,
      );
      const result = runCli(directory, ["counter.ts"]);
      expect(result.stdout).toContain("tla-ts calls set with Counter := newCounter(start)\n");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    const getMeterRun = (bound: number, newMeter: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), BOX);
      writeFileSync(
        join(directory, "meter.ts"),
        `import * as Box from "./box.ts";\nexport interface Counter {\n  count: number;\n  bump(): Counter;\n}\nexport const makeCounter = (start: 0 | 1): Box.Box<Counter> => {\n  const counter: Counter = { count: start, bump: () => counter };\n  return Box.of(counter);\n};\nexport interface Meter {\n  read(): number;\n}\nexport const fromCounter = (counter: Counter): Meter => ({ read: () => counter.count });\n${newMeter}let reading = 0;\nexport const measure = (meter: Meter) => {\n  reading = meter.read();\n};\nexport const isLow = () => reading < ${bound};\n`,
      );
      const meters =
        newMeter === ""
          ? "[0, 1].map((start) => model.fromCounter(Box.run(model.makeCounter(start))))"
          : "[0, 1, 2].map((level) => model.newMeter(level))";
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const Box = await import(${JSON.stringify(pathToFileURL(join(directory, "box.ts")).href)});\nconst model = await import(${JSON.stringify(pathToFileURL(join(directory, "meter.ts")).href)});\nconsole.log(${meters}.some((meter) => (model.measure(meter), !model.isLow())));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
      return { node, cli: runCli(directory, ["meter.ts"]) };
    };
    const NEW_METER =
      "export const newMeter = (level: 0 | 1 | 2): Meter => ({ read: () => level });\n";

    it("unwraps no argument of a constructor where another constructor needs none", () => {
      const result = getMeterRun(3, NEW_METER);
      expect(result.node).toBe("false");
      expect(result.cli.stdout).toContain("tla-ts calls measure with Meter := newMeter(level)\n");
      expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result where another constructor needs no unwrapped argument", () => {
      const result = getMeterRun(2, NEW_METER);
      expect(result.node).toBe("true");
      expect(result.cli.stdout).toContain("Error: Invariant isLow is violated.");
    });

    it("unwraps a constructor's argument where no other constructor builds the type", () => {
      const result = getMeterRun(2, "");
      expect(result.node).toBe("false");
      expect(result.cli.stdout).toContain(
        "tla-ts calls measure with Counter := Box.run(makeCounter(start)); Meter := fromCounter(counter)\n",
      );
      expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
    });
  });

  describe.each([
    ["a pair", "[number, number]", "Array.isArray(box.value)", "[1, 2]"],
    ["a boolean", "boolean", 'typeof box.value === "boolean"', "true"],
  ])(
    "tells apart the values that one constructor builds for a number and %s",
    (_name, other, test, argument) => {
      const getRun = (body: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "model.ts"),
          `export class Box<A> {\n  readonly value: A;\n  constructor(value: A) {\n    this.value = value;\n  }\n}\nexport const count = (box: Box<number> | Box<${other}>) => {\n  ${body.replace("TEST", test)}\n};\n`,
        );
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); console.log(JSON.stringify([1, ${argument}].map((value) => { try { return model.count(new model.Box(value)); } catch (error) { return error.message; } })));`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        return { node: node.stdout.trim(), cli: runCli(directory, ["-strictThrows", "model.ts"]) };
      };

      it("agrees with Node", () => {
        const result = getRun("return TEST ? 2 : 1;");
        expect(result.node).toBe("[1,2]");
        expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
        expect(result.cli.status).toBe(0);
      });

      it("stops where a call on the other type throws", () => {
        const result = getRun('if (TEST) throw new Error("other");\n  return 1;');
        expect(result.node).toBe('[1,"other"]');
        expect(result.cli.stdout).toContain('"count throws: other"');
        expect(result.cli.status).toBe(10);
      });
    },
  );

  describe("tells apart the values that two signatures of one constructor build for one type", () => {
    const HOLDER =
      "export interface Holder<A> {\n  readonly value: A;\n  read(): A;\n}\nexport const lift: {\n  <A, B extends A>(self: A, refinement: (a: A) => a is B): Holder<B>;\n  <B extends A, A = B>(self: B, predicate: (a: A) => boolean): Holder<B>;\n} = (self: any, _predicate: any) => ({ value: self, read: () => self });\n";
    const getRun = (body: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "holder.ts"), HOLDER);
      writeFileSync(
        join(directory, "model.ts"),
        `import { type Holder, lift } from "./holder.ts";\nexport const first = (holder: Holder<[number, number]>) => {\n  ${body}\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const Holder = await import(${JSON.stringify(pathToFileURL(join(directory, "holder.ts")).href)}); const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); console.log(JSON.stringify([[0, 0], [1, 0]].map((pair) => { try { return model.first(Holder.lift(pair, () => true)); } catch (error) { return error.message; } })));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      return { node: node.stdout.trim(), cli: runCli(directory, ["-strictThrows", "model.ts"]) };
    };

    it("agrees with Node", () => {
      const result = getRun("return holder.read()[0];");
      expect(result.node).toBe("[0,1]");
      expect(result.cli.stdout).toContain(
        "Holder<[number, number]> := lift(self, refinement), lift(self, predicate)",
      );
      expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.cli.status).toBe(0);
    });

    it("stops where a call on one of them throws", () => {
      const result = getRun('if (holder.read()[0] === 0) throw new Error("zero");\n  return 1;');
      expect(result.node).toBe('["zero",1]');
      expect(result.cli.stdout).toContain('"first throws: zero"');
      expect(result.cli.status).toBe(10);
    });
  });

  describe("names the type of each parameter whose values it can't list", () => {
    const getModel = (last: number) =>
      `interface Tree {\n  readonly children: readonly Tree[];\n}\nexport const size = (tree: Tree) => tree.children.length;\nexport const show = (value: { readonly key: string } | { readonly key: number }) => String(value.key);\nexport const first = (pair: { readonly 0: boolean; readonly 1: string }) => pair[0];\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTES = [
      "tla-ts calls no size: its parameter tree takes values it can't list: Tree holds itself, so it has no end",
      "tla-ts calls no show: its parameter value takes values it can't list: { readonly key: number; } | { readonly key: string; } mixes values that TLC can't compare, such as a string and a number",
      "tla-ts calls no first: its parameter pair takes values it can't list: { readonly 0: boolean; readonly 1: string; } has numeric keys, so every key must be a number with the same value type",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "reasons.ts"), getModel(3));
      expect(runNode(directory, "reasons.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "reasons.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "reasons.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./reasons.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "reasons.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  it("keeps the symbol id in a field name after importing an unused function", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{"type":"module"}\n');
    writeFileSync(
      join(directory, "tsconfig.json"),
      '{"compilerOptions":{"strict":true,"module":"nodenext","types":[],"allowImportingTsExtensions":true,"noEmit":true}}\n',
    );
    writeFileSync(
      join(directory, "parameters.ts"),
      "export function make(point: number): 0 {\n  return 0;\n}\n",
    );
    writeFileSync(
      join(directory, "types.ts"),
      "declare const token: unique symbol;\nexport interface Item {\n  readonly [token]: boolean;\n}\n",
    );
    writeFileSync(
      join(directory, "check.ts"),
      'import "./parameters.ts";\nimport type { Item } from "./types.ts";\nexport const inspect = (item: Item): 0 => 0;\nexport const answer = (): 0 => 0;\n',
    );
    expect(runNode(directory, "check.ts").status).toBe(0);
    const result = runCli(directory, ["check.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "tla-ts calls no inspect: its parameter item takes values it can't list: Item isn't finite: TLA+ can't name the field __@token@14\n",
    );
  });

  describe("names the union that holds itself when another union first reaches its member", () => {
    const getModel = (last: number) =>
      `interface Cell<T> {\n  readonly value: T;\n}\ninterface Item {\n  readonly next: Item | undefined;\n  readonly mark: 0 | 1;\n}\nexport const build = (cell: Cell<Item | null>) => cell.value?.mark;\nexport const turn = (cell: Cell<Item | undefined>) => cell.value?.mark;\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTES = [
      "tla-ts calls no build: its parameter cell takes values it can't list: Item holds itself, so it has no end",
      "tla-ts calls no turn: its parameter cell takes values it can't list: Item | undefined holds itself, so it has no end",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cells.ts"), getModel(3));
      expect(runNode(directory, "cells.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "cells.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cells.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./cells.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "cells.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  describe("names the type that holds itself from each export's own parameter", () => {
    const getModel = (last: number) =>
      `interface Left {\n  readonly right?: Right;\n  readonly mark: 0 | 1;\n}\ninterface Right {\n  readonly left?: Left;\n}\nexport const lean = (left: Left) => left.mark;\nexport const turn = (right: Right) => right.left === undefined;\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTES = [
      "tla-ts calls no lean: its parameter left takes values it can't list: Left holds itself, so it has no end",
      "tla-ts calls no turn: its parameter right takes values it can't list: Right holds itself, so it has no end",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cycle.ts"), getModel(3));
      expect(runNode(directory, "cycle.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "cycle.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cycle.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./cycle.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "cycle.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  describe("constructs each instantiation of a generic class from its own type argument", () => {
    const getModel = (last: number) =>
      `export class Box<T> {\n  readonly value: T;\n  constructor(value: T) {\n    this.value = value;\n  }\n  get() {\n    return this.value;\n  }\n}\nexport const make = <T>(value: T) => new Box(value);\nexport const both = (small: Box<0 | 1>, large: Box<0 | 1 | 2>) => {\n  if (small.get() === 1 && large.get() === ${last}) throw new Error("both");\n  return small.get() + large.get();\n};\n`;
    const NOTE =
      "tla-ts calls both with Box<0 | 1> := make(value), new Box(value); Box<0 | 1 | 2> := make(value), new Box(value)";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModel(3));
      expect(runNode(directory, "box.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "box.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { both, make } from "./box.ts"; both(make(1), make(2));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: both");
      const result = runCli(directory, ["-strictThrows", "box.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"both throws: both"');
    });
  });

  it("passes no constructed value that reads fewer names than its parameter's in type argument holds", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "reader.ts"),
      `export interface Reader<in Name extends string> {
  readonly read: (name: Name) => number;
}
const readA = (name: "a") => {
  if (name !== "a") throw new TypeError("Only a can be read");
  return 1;
};
export const newReaderOfA = (): Reader<"a"> => ({ read: readA });
let total = 0;
export const readB = (reader: Reader<"a" | "b">) => {
  total = reader.read("b");
};
export const isSmall = () => total < 2;
`,
    );
    writeFileSync(
      join(directory, "run.mjs"),
      'import { isSmall, readB } from "./reader.ts";\nreadB({ read: () => 2 });\nconsole.log(isSmall());\n',
    );
    expect(runNode(directory, "run.mjs").stdout).toBe("false\n");
    const result = runCli(directory, ["reader.ts"]);
    expect(result.stdout).toContain("Error: Invariant isSmall is violated.");
    expect(result.status).toBe(12);
  });

  describe("names the bound variables of a domain it found before as it named them the first time", () => {
    const getModel = (last: number) =>
      `export const pick = <E extends readonly (0 | 1)[]>(elements: E) => elements.length;\nexport const take = <F extends readonly (0 | 1)[]>(items: F) => {\n  if (items.length === ${last}) throw new Error("take");\n  return items.length;\n};\n`;
    const NOTES = [
      "tla-ts calls pick with E := UNION {[1..length -> (({0, 1}))] : length \\in 0..3}; arrays up to length 3",
      "tla-ts calls take with F := UNION {[1..length_3 -> (({0, 1}))] : length_3 \\in 0..3}; arrays up to length 3",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(4));
      expect(runNode(directory, "pick.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(3));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { take } from "./pick.ts"; take([0, 0, 0]);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: take");
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"take throws: take"');
    });
  });

  describe("replays the array length and tuple element of a type parameter's bound", () => {
    const checkRows = (last: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "rows.ts"),
        `type Batch = readonly [readonly 0[]];\nexport const length_2 = (items: readonly 0[]) => items.length;\nexport const read = <First extends Batch>(rows: First) => rows[0].length;\nexport const check = <Second extends Batch>(rows: Second) => {\n  if (rows[0].length === ${last}) throw new Error("rows");\n  return rows[0].length;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { read, check } from "./rows.ts"; for (const row of [[], [0], [0, 0], [0, 0, 0]]) if (read([row]) !== check([row])) throw new Error("length");',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const result = runCli(directory, ["-strictThrows", "rows.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls read with First := {<<element>> : element \\in (UNION {[1..length_4 -> ({0})] : length_4 \\in 0..3})}; arrays up to length 3",
      );
      expect(result.stdout).toContain(
        "tla-ts calls check with Second := {<<element_3>> : element_3 \\in (UNION {[1..length_7 -> ({0})] : length_7 \\in 0..3})}; arrays up to length 3",
      );
      return { node, result };
    };

    it("checks the same four lengths as Node", () => {
      const checks = checkRows(4);
      expect(checks.node.status).toBe(0);
      expect(checks.result.status).toBe(0);
      expect(checks.result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("reports the throw on the last length", () => {
      const checks = checkRows(3);
      expect(checks.node.stderr).toContain("Error: rows");
      expect(checks.result.status).not.toBe(0);
      expect(checks.result.stdout).toContain('"check throws: rows"');
    });
  });

  describe("stops comparing the types of a field that grow without end", () => {
    const getModel = (last: number) =>
      `export class Box<T> {\n  readonly held?: ReadonlySet<Box<Box<T>>>;\n  readonly made?: ReadonlySet<Box<() => T>>;\n  readonly kept?: ReadonlySet<Box<{ readonly item: T }>>;\n  readonly size: 0 | 1;\n  constructor(\n    size: 0 | 1,\n    held?: ReadonlySet<Box<Box<T>>>,\n    made?: ReadonlySet<Box<() => T>>,\n    kept?: ReadonlySet<Box<{ readonly item: T }>>,\n  ) {\n    this.size = size;\n    this.held = held;\n    this.made = made;\n    this.kept = kept;\n  }\n  get() {\n    return this.size;\n  }\n}\nexport const read = (box: Box<0 | 1>) => {\n  if (box.get() === ${last}) throw new Error("read");\n  return box.get();\n};\n`;
    const NOTES = [
      "tla-ts calls new Box without held: ReadonlySet<Box<Box<unknown>>> | undefined holds types that grow without end",
      "tla-ts calls new Box without made: ReadonlySet<Box<() => unknown>> | undefined holds types that grow without end",
      "tla-ts calls new Box without kept: ReadonlySet<Box<{ readonly item: unknown; }>> | undefined holds types that grow without end",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "grow.ts"), getModel(3));
      expect(runNode(directory, "grow.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "grow.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "grow.ts"), getModel(1));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { Box, read } from "./grow.ts"; read(new Box(1));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: read");
      const result = runCli(directory, ["-strictThrows", "grow.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"read throws: read"');
    });
  });

  describe("stops comparing a type's values at the first member or field that TLC can't compare", () => {
    const DEPTH = 40;
    const getModel = (thrown: string) =>
      `export const pick = (flag: boolean, mixed?: "a" | 0 | Box, held?: 0 | Holder) => {\n  if (${thrown}) throw new Error("pick");\n  return 0;\n};\nexport interface Box {\n  readonly node: Node${DEPTH};\n}\nexport interface Holder {\n  readonly tag: string | number | Node${DEPTH};\n  readonly node: Node${DEPTH};\n}\nexport class Node0 {\n  read() {\n    return 0;\n  }\n}\n${Array.from(
        { length: DEPTH },
        (_value, index) =>
          `export class Node${index + 1} {\n  declare readonly left: Node${index};\n  declare readonly right: Node${index};\n  read() {\n    return ${index + 1};\n  }\n}\n`,
      ).join("")}`;
    const NOTES = [
      "tla-ts calls pick without mixed: its parameter mixed is a union of string, number and object, whose values TLC can't compare",
      "tla-ts calls pick without held: its parameter held is a union of number and object, whose values TLC can't compare",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel('mixed === "a"'));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { pick } from "./pick.ts"; pick(false); pick(true);',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel("flag && held === undefined"));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { pick } from "./pick.ts"; pick(true);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: pick");
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"pick throws: pick"');
    });
  });

  describe("compares a union's members once for each class they share", () => {
    const DEPTH = 40;
    const getModel = (parameter: string, thrown: string) =>
      `export const pick = (flag: boolean, ${parameter}) => {
  if (${thrown}) throw new Error("pick");
  return 0;
};
export interface Box {
  readonly node: Node${DEPTH};
}
export interface Holder {
  readonly tag: Node${DEPTH};
  readonly node: Node${DEPTH};
}
export class Node0 {
  read() {
    return 0;
  }
}
${Array.from(
  { length: DEPTH },
  (_value, index) =>
    `export class Node${index + 1} {
  declare readonly left: Node${index};
  declare readonly right: Node${index};
  read() {
    return ${index + 1};
  }
}
`,
).join("")}`;
    const PROJECT = JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "esnext",
        module: "esnext",
        moduleResolution: "bundler",
        types: [],
        noEmit: true,
      },
      include: ["*.ts"],
    });
    const runModels = (parameter: string, thrown: string, calls: string, project?: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(parameter, thrown));
      if (project !== undefined) writeFileSync(join(directory, "tsconfig.json"), project);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { pick, Node${DEPTH} } from "./pick.ts"; const node = new Node${DEPTH}(); ${calls}`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      return { node, result: runCli(directory, ["-strictThrows", "pick.ts"]) };
    };
    const OBJECT_CALLS =
      "for (const flag of [false, true]) { pick(flag, { node }); pick(flag, { node, tag: node }); }";

    it("passes objects that both hold the classes, as Node does", () => {
      const checks = runModels("mixed: Box | Holder", '"none" in mixed', OBJECT_CALLS);
      expect(checks.node.status).toBe(0);
      expect(checks.result.stdout).toContain("Model checking completed. No error has been found.");
      expect(checks.result.status).toBe(0);
    });

    it("reports the throw for the object with a tag", () => {
      const checks = runModels("mixed: Box | Holder", 'flag && "tag" in mixed', OBJECT_CALLS);
      expect(checks.node.stderr).toContain("Error: pick");
      expect(checks.result.stdout).toContain('"pick throws: pick"');
      expect(checks.result.status).not.toBe(0);
    });

    it("calls a function in a project without a union that mixes an object and a string", () => {
      const checks = runModels(
        'mixed?: "a" | 0 | Box',
        'mixed === "a"',
        "pick(false); pick(true);",
        PROJECT,
      );
      expect(checks.node.status).toBe(0);
      expect(checks.result.stdout).toContain(
        "tla-ts calls pick without mixed: its parameter mixed is a union of string, number and object, whose values TLC can't compare",
      );
      expect(checks.result.status).toBe(0);
    });
  });

  describe("constructs no class inside the construction of the same class", () => {
    const getModel = (last: number) =>
      `export class Box<T> {\n  readonly value: T;\n  constructor(value: T) {\n    this.value = value;\n  }\n  get() {\n    return this.value;\n  }\n}\nexport const make = <T>(value: T) => new Box(value);\ninterface Pair {\n  readonly first: Box<0 | 1>;\n}\nexport const open = (pair: Pair) => {\n  if (pair.first.get() === ${last}) throw new Error("open");\n  return pair.first.get();\n};\nexport const wrap = (box: Box<Pair>) => box.get().first.get();\n`;
    const NOTES = [
      "tla-ts calls open with Box<0 | 1> := make(value), new Box(value)",
      "tla-ts calls no wrap: its parameter box is an instance of a class, whose values tla-ts can't list",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(3));
      expect(runNode(directory, "pair.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(1));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { make, open } from "./pair.ts"; open({ first: make(1) });',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: open");
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"open throws: open"');
    });
  });

  it("names the type that holds itself in each function that takes it", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "chain.ts"),
      `interface Shelf<T> {\n  readonly chain: Chain | null;\n}\ninterface Slot<T> {\n  readonly item?: T;\n}\ninterface Chain {\n  readonly shelf: Shelf<Slot<0>>;\n}\nexport class Pair {\n  readonly left: Shelf<boolean>;\n  readonly right: Shelf<0>;\n  constructor(left: Shelf<boolean>, right: Shelf<0>) {\n    this.left = left;\n    this.right = right;\n  }\n}\nexport const isPair = (pair: Pair) => pair !== null;\nexport const isChain = (chain: Chain | null) => chain === null;\nexport const isSlot = (slot: Slot<Chain>) => slot !== null;\n`,
    );
    const result = runCli(directory, ["chain.ts"]);
    for (const note of [
      "tla-ts calls no isPair: its parameter pair is an instance of a class, whose values tla-ts can't list",
      "tla-ts calls no isChain: its parameter chain takes values it can't list: Chain | null holds itself, so it has no end",
      "tla-ts calls no isSlot: its parameter slot takes values it can't list: Chain holds itself, so it has no end",
    ]) {
      expect(result.stdout).toContain(note);
    }
  });

  describe("constructs a class that it couldn't construct inside its own construction", () => {
    const getModel = (last: number) =>
      `interface Shelf {\n  readonly box: Box<0 | 1> | null;\n}\nexport class Box<T> {\n  readonly shelf: Shelf;\n  readonly item: T;\n  constructor(shelf: Shelf, item: T) {\n    this.shelf = shelf;\n    this.item = item;\n  }\n}\nexport const make = (item: 0 | 1): Box<0 | 1> => new Box({ box: null }, item);\nexport const unpack = (box: Box<Box<0 | 1>>) => box.item.item;\nexport const open = (shelf: Shelf) => {\n  if (shelf.box?.item === ${last}) throw new Error("open");\n  return shelf.box === null;\n};\n`;
    const NOTES = [
      "tla-ts calls no unpack: its parameter box is an instance of a class, whose values tla-ts can't list",
      "tla-ts calls open with Box<0 | 1> := make(item)",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "shelf.ts"), getModel(3));
      expect(runNode(directory, "shelf.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "shelf.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "shelf.ts"), getModel(1));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { make, open } from "./shelf.ts"; open({ box: make(1) });',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: open");
      const result = runCli(directory, ["-strictThrows", "shelf.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"open throws: open"');
    });
  });

  describe("constructs a class as deep as the construction where it first found it allows", () => {
    const CLASSES =
      "export class Leaf {\n  readonly value: 0 | 1;\n  constructor(value: 0 | 1) {\n    this.value = value;\n  }\n}\nexport class Middle {\n  readonly leaf: Leaf;\n  constructor(leaf: Leaf) {\n    this.leaf = leaf;\n  }\n}\nexport class Top {\n  readonly middle: Middle;\n  constructor(middle: Middle) {\n    this.middle = middle;\n  }\n}\n";
    const getModel = (isTopFirst: boolean, last: number) => {
      const readMiddle = `export const readMiddle = (middle: Middle) => {\n  if (middle.leaf.value === ${last}) throw new Error("readMiddle");\n  return middle.leaf.value;\n};\n`;
      const readTop = "export const readTop = (top: Top) => top.middle.leaf.value;\n";
      return CLASSES + (isTopFirst ? readTop + readMiddle : readMiddle + readTop);
    };
    const NOTES = [
      "tla-ts calls readMiddle with Leaf := new Leaf(value); Middle := new Middle(leaf)",
      "tla-ts calls no readTop: its parameter top is an instance of a class, whose values tla-ts can't list",
    ];

    for (const isTopFirst of [false, true]) {
      const order = isTopFirst ? "readTop" : "readMiddle";

      it(`agrees with Node when ${order} comes first`, () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "chain.ts"), getModel(isTopFirst, 3));
        expect(runNode(directory, "chain.ts").status).toBe(0);
        const result = runCli(directory, ["-strictThrows", "chain.ts"]);
        expect(result.status).toBe(0);
        for (const note of NOTES) expect(result.stdout).toContain(note);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
      });

      it(`rejects another result when ${order} comes first`, () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "chain.ts"), getModel(isTopFirst, 1));
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            'import { Leaf, Middle, readMiddle } from "./chain.ts"; readMiddle(new Middle(new Leaf(1)));',
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stderr).toContain("Error: readMiddle");
        const result = runCli(directory, ["-strictThrows", "chain.ts"]);
        expect(result.status).not.toBe(0);
        for (const note of NOTES) expect(result.stdout).toContain(note);
        expect(result.stdout).toContain('"readMiddle throws: readMiddle"');
      });
    }
  });

  describe("calls an export only where its argument lists fit in a set", () => {
    const getModel = (last: number) =>
      `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;\ntype Small = 0 | 1 | 2 | 3 | 4;\nexport const pair = (a: Digit, b: Digit) => {\n  if (a === 9 && b === ${last}) throw new Error("pair " + a + b);\n  return a + b;\n};\nexport const triple = (a: Small, b: Small, c: Small) => {\n  throw new Error("triple " + a + b + c);\n};\n`;
    const NOTE =
      "tla-ts calls no triple: its parameters make 125 argument lists, more than the 100 it lists";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bound.ts"), getModel(10));
      expect(runNode(directory, "bound.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "-maxSetSize", "100", "bound.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bound.ts"), getModel(9));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { pair } from "./bound.ts"; pair(9, 9);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: pair 99");
      const result = runCli(directory, ["-strictThrows", "-maxSetSize", "100", "bound.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('the second argument was:\n"pair 99"');
    });
  });

  describe("names an export whose parameter has more values than a double can count", () => {
    const getModel = (last: number) =>
      `export const apply = (f: (a: number) => (b: number) => (c: number) => (d: number) => boolean) =>\n  f(0)(0)(0)(0);\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTE =
      "tla-ts calls no apply: its parameter f takes values it can't list: (a: number) => (b: number) => (c: number) => (d: number) => boolean isn't finite: it has more than 1000000 values, which TLC lists at most";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "nested.ts"), getModel(3));
      expect(runNode(directory, "nested.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "nested.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "nested.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./nested.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "nested.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  describe("names an export that a constant of the runtime's modules takes", () => {
    const getModel = (last: number) =>
      `export const Empty = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("Empty " + code);\n  return code + 1;\n};\nexport const None = (flag: boolean) => !flag;\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "empty.ts"), getModel(3));
      expect(runNode(directory, "empty.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "empty.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "empty.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { Empty } from "./empty.ts"; Empty(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: Empty 2");
      const result = runCli(directory, ["-strictThrows", "empty.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('the second argument was:\n"Empty 2"');
    });
  });

  describe("checks a model without state", () => {
    const getModel = (binding: string) =>
      `const g = ${binding};\nexport const isSet = (): boolean => g !== null;\n`;

    it("agrees with Node where the check runs", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "held.ts"), getModel("[1, 2]"));
      expect(runNode(directory, "held.ts").status).toBe(0);
      const result = runCli(directory, ["held.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("checks on the heap model, rather than failing its config, where the lowered state stops", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "held.ts"), getModel("globalThis as unknown as object"));
      expect(runNode(directory, "held.ts").status).toBe(0);
      const result = runCli(directory, ["held.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.stdout).not.toContain("lowered state");
      expect(result.stdout).not.toContain("did not specify the initial state predicate");
    });
  });

  describe("stops where an export that may return a boolean is false and reads no state", () => {
    const STATE = "let count = 0;\nexport const add = () => {\n  if (count < 2) count += 1;\n};\n";
    const STOP =
      "tla-ts can't tell whether isOk is an invariant: it resolves to false, and only a function that returns a boolean is one";
    const RETURNED_STOP =
      "tla-ts can't tell whether isOk is an invariant: it returns false, and its return type may be a boolean but needn't be";
    const PASS = "Model checking completed. No error has been found.";
    const CASES = [
      {
        name: "resolves to false",
        body: "async (): Promise<boolean> => {\n  await null;\n  return false;\n}",
        node: "false",
        status: 75,
        text: STOP,
      },
      {
        name: "resolves to false at once",
        body: "async () => false",
        node: "false",
        status: 75,
        text: STOP,
      },
      {
        name: "resolves to true",
        body: "async () => true",
        node: "true",
        status: 0,
        text: PASS,
      },
      {
        name: "resolves to 0",
        body: "async () => 0",
        node: "0",
        status: 0,
        text: PASS,
      },
      {
        name: "rejects",
        body: 'async (): Promise<boolean> => {\n  throw new Error("no");\n}',
        node: "rejects no",
        status: 0,
        text: "isOk rejects (not a violation): no",
      },
      {
        name: "never settles",
        body: "async () => new Promise<boolean>(() => {})",
        node: "pending",
        status: 0,
        text: PASS,
      },
      {
        name: "returns false as boolean | undefined",
        body: "(): boolean | undefined => false",
        node: "false",
        status: 75,
        text: RETURNED_STOP,
      },
      {
        name: "returns false as any",
        body: "(): any => false",
        node: "false",
        status: 75,
        text: RETURNED_STOP,
      },
      {
        name: "returns false as unknown",
        body: "(): unknown => false",
        node: "false",
        status: 75,
        text: RETURNED_STOP,
      },
      {
        name: "returns true as boolean | undefined",
        body: "(): boolean | undefined => true",
        node: "true",
        status: 0,
        text: PASS,
      },
      {
        name: "returns undefined as boolean | undefined",
        body: "(): boolean | undefined => undefined",
        node: "undefined",
        status: 0,
        text: PASS,
      },
      {
        name: "returns 0 as number | false",
        body: "(): number | false => 0",
        node: "0",
        status: 0,
        text: PASS,
      },
      {
        name: "returns an object as unknown",
        body: "(): unknown => ({ size: 0 })",
        node: "{ size: 0 }",
        status: 0,
        text: PASS,
      },
    ];
    const runMode = (directory: string, mode: string) =>
      spawnSync(process.execPath, [DIST_CLI, "model.ts"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, TLA_TS_STEP_ENGINE: mode },
      });

    describe.each([
      ["no state", ""],
      ["state", STATE],
    ])("in a module with %s", (_kind, state) => {
      it.each(CASES)("checks one that $name", (entry) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "model.ts"), `${state}export const isOk = ${entry.body};\n`);
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); const pending = new Promise((resolve) => setImmediate(resolve, "pending")); console.log(await Promise.race([model.isOk(), pending]).catch((error) => "rejects " + error.message));`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stdout.trim()).toBe(entry.node);
        for (const mode of ["differential", "off"]) {
          const result = runMode(directory, mode);
          expect(result.stdout).toContain(entry.text);
          expect(result.status).toBe(entry.status);
        }
      });
    });

    describe.each([
      ["resolves to", "async ()", STOP],
      ["returns", "(): unknown", RETURNED_STOP],
    ])("where the export %s false", (_verb, signature, stop) => {
      it.each(["differential", "off"])("stops in a later call with the engine %s", (mode) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "model.ts"),
          `const make = () => {\n  let count = 0;\n  return { next: () => (count = Math.min(count + 1, 2)) };\n};\nconst counter = make();\nexport const isOk = ${signature} => counter.next() < 2;\n`,
        );
        const result = runMode(directory, mode);
        expect(result.stdout).toContain(stop);
        expect(result.status).toBe(75);
      });

      it.each(["differential", "off"])(
        "stops after a callback in another export writes what it reads with the engine %s",
        (mode) => {
          const directory = copyFixtures("passing");
          writeFileSync(
            join(directory, "model.ts"),
            `const box = { count: 0 };\nexport const bump = () =>\n  [box].forEach((item) => {\n    item.count = Math.min(item.count + 1, 2);\n  });\nexport const isOk = ${signature} => box.count < 2;\n`,
          );
          const node = spawnSync(
            process.execPath,
            [
              "--input-type=module",
              "-e",
              'const model = await import("./model.ts"); const first = await model.isOk(); model.bump(); model.bump(); console.log(first, await model.isOk());',
            ],
            { cwd: directory, encoding: "utf8" },
          );
          expect(node.stdout).toBe("true false\n");
          const result = runMode(directory, mode);
          expect(result.stdout).toContain(stop);
          expect(result.status).toBe(75);
        },
      );

      it.each([
        ["before", (read: string, isOk: string) => read + isOk],
        ["after", (read: string, isOk: string) => isOk + read],
      ])("reports the violation of an export %s it", (_place, getSource) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "model.ts"),
          getSource(
            "export const read = () => (undefined as any).size;\n",
            `export const isOk = ${signature} => false;\n`,
          ),
        );
        const result = runCli(directory, ["model.ts"]);
        expect(result.status).toBe(10);
        expect(result.stdout).toContain(stop);
        expect(result.stdout).toContain("read throws: TypeError");
        expect(result.stdout).toContain('the second argument was:\n"TypeError: ');
      });
    });
  });

  describe("calls an export with a type that a file declares under the name of a built-in one", () => {
    const TYPES = [
      ["Set<Item>", "Set<1 | 2>"],
      ["ReadonlySet<Item>", "ReadonlySet<1 | 2>"],
      ["Map<Item>", "Map<1 | 2>"],
      ["Map<Key, Item>", 'Map<"a", 1 | 2>'],
      ["ReadonlyMap<Key, Item>", 'ReadonlyMap<"a", 1 | 2>'],
      ["Iterable<Item>", "Iterable<1 | 2>"],
    ];
    const getModel = (declared: string, used: string, size: string) =>
      `interface ${declared} {\n  item: Item;\n}\nexport const read = (box: ${used}) => {\n  if (![1, 2].includes(box.item)) throw new TypeError("not an item");\n  return box.item === 2 ? ${size} : 0;\n};\n`;
    const callInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          'const model = await import("./model.ts"); console.log(model.read({ item: 1 }), model.read({ item: 2 }));',
        ],
        { cwd: directory, encoding: "utf8" },
      );

    it.each(TYPES)("agrees with Node on an interface %s", (declared, used) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.ts"), getModel(declared, used, "box.item"));
      expect(callInNode(directory).stdout).toBe("0 2\n");
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.status).toBe(0);
    });

    it("still calls an export with JavaScript's Set where the file adds a field to it", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        "declare global {\n  interface Set<T> {\n    label?: T;\n  }\n}\nexport const read = (items: Set<1 | 2>) => (items.size === 2 ? (undefined as any).size : 0);\n",
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          'const model = await import("./model.ts"); model.read(new Set([1, 2]));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const text = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(node.stderr).toContain(text);
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout).toContain(`read throws: ${text}`);
      expect(result.status).toBe(10);
    });

    it.each(TYPES)("reports what throws in Node for an interface %s", (declared, used) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        getModel(declared, used, "(undefined as any).size"),
      );
      const text = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(callInNode(directory).stderr).toContain(text);
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout).toContain(`read throws: ${text}`);
      expect(result.status).toBe(10);
    });
  });

  describe("calls no export whose record of optional fields has more values than TLC lists", () => {
    const getModel = (count: number, throws: string) =>
      `export const pick = (options: { ${Array.from({ length: count }, (_value, index) => `f${index}?: boolean`).join("; ")} }) => {\n  if (${throws}) throw new Error("pick " + Object.keys(options).join());\n  return Object.keys(options).length;\n};\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "options.ts"),
        getModel(24, "options.f0 === true && options.f1 === false"),
      );
      expect(runNode(directory, "options.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "options.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toMatch(
        /tla-ts calls no pick: its parameter options takes values it can't list: .* isn't finite: it has more than 1000000 values, which TLC lists at most/,
      );
      expect(result.stdout).toContain(
        "tla-ts can't check any export of options.ts: it calls no function that it exports, for the reasons above\n",
      );
      expect(result.stdout).not.toContain("No error has been found");
    });

    describe("lists records whose TLA+ is exactly 1,000,000 characters", () => {
      const runLength = (length: number) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "flag.ts"),
          `export const count = (flag: { a?: "${"x".repeat(length)}" }, held: object) => Object.keys(flag).length + Object.keys(held).length;\n`,
        );
        return runCli(directory, ["-strictThrows", "flag.ts"]).stdout;
      };

      it("lists the records at the limit", () => {
        const stdout = runLength(999_960);
        expect(stdout).toContain("its parameter held takes values it can't list");
        expect(stdout).not.toContain("would run past");
      });

      it("notes records one character over the limit", () => {
        const stdout = runLength(999_961);
        expect(stdout).toContain("its parameter flag takes values it can't list");
        expect(stdout).toContain("its 2 records' TLA+ would run past 1,000,000 characters");
      });
    });

    it("notes an export whose records' TLA+ is too long to write", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "flags.ts"),
        `export const count = (flags: { ${Array.from({ length: 12 }, (_value, index) => `f${index}?: "${"x".repeat(32)}"`).join("; ")} }) => Object.keys(flags).length;\n`,
      );
      expect(runNode(directory, "flags.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "flags.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain("records' TLA+ would run past 1,000,000 characters");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "options.ts"),
        getModel(2, "options.f0 === true && options.f1 === false"),
      );
      const result = runCli(directory, ["-strictThrows", "options.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('the second argument was:\n"pick f0,f1"');
    });
  });

  describe("says what a check of a module's exports leaves unchecked", () => {
    const check = (file: string, source: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), source);
      expect(runNode(directory, file).status).toBe(0);
      return runCli(directory, [file]);
    };

    it("checks no export of a module that exports no function by name", () => {
      const result = check(
        "kinds.ts",
        'export type Kind = "a" | "b";\nexport declare const brand: unique symbol;\nconst label: Kind = "a";\nexport default label;\n',
      );
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        "\ntla-ts can't check any export of kinds.ts: it calls only the functions that a module exports by name, and kinds.ts exports none\nFinished in ",
      );
      expect(result.stdout).not.toContain("No error has been found");
    });

    describe("a module that exports only a factory", () => {
      const getFactory = (limit: number) =>
        `export function createCounter() {\n  let count = 0;\n  return {\n    add() {\n      if (count < 2) count += 1;\n      if (count === ${limit}) throw new Error("add " + count);\n    },\n    read: () => count,\n  };\n}\n`;
      const model =
        "const counter = createCounter();\nexport const add = () => {\n  counter.add();\n};\nexport const isSmall = () => counter.read() < 3;\n";

      it("notes that no call reaches the factory's methods", () => {
        const result = check("counter.ts", getFactory(2));
        expect(getExit(result)).toEqual([0, ""]);
        expect(result.stdout).toContain(
          "tla-ts calls createCounter, but not the methods of what it returns: add, read\n",
        );
      });

      it("passes where the file's own model calls the methods", () => {
        const result = check("counter.ts", `${getFactory(3)}${model}`);
        expect(getExit(result)).toEqual([0, ""]);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
        expect(result.stdout).not.toContain("but not the methods");
      });

      it("fails where a method that the model calls breaks its invariant", () => {
        const result = check(
          "counter.ts",
          `${getFactory(3)}${model.replace("read() < 3", "read() < 2")}`,
        );
        expect(result.status).toBe(12);
        expect(result.stdout).toContain("Invariant isSmall is violated.");
      });
    });

    it("checks a script that exports nothing as Node runs it", () => {
      const result = check(
        "script.ts",
        'export {};\nconst label = (kind: "a") => kind;\nlabel("a");\n',
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.stdout).not.toContain("tla-ts can't check");
    });

    it("notes a boolean export with parameters in a model with state, which it checks only for a throw", () => {
      const result = check(
        "balances.ts",
        'let balances = { alice: 2, bob: 2 };\nexport const transfer = (from: "alice" | "bob", to: "alice" | "bob", amount: 1 | 2) => {\n  if (balances[to] + amount > 6) return;\n  balances[from] -= amount;\n  balances[to] += amount;\n};\nexport const nonNeg = (who: "alice" | "bob") => balances[who] >= 0;\n',
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain(
        "tla-ts checks nonNeg only for a throw: it returns a boolean but takes parameters, and only a function with none is an invariant",
      );
    });

    it("notes no boolean export with parameters in a module without state", () => {
      const result = check("even.ts", "export const isEven = (value: 1 | 2) => value % 2 === 0;\n");
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).not.toContain("only for a throw");
    });

    it("counts the exports that it calls where it calls some", () => {
      const result = check(
        "partial.ts",
        "export const flip = (flag: boolean) => !flag;\nexport const keep = (value: never) => value;\n",
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no keep: its parameter value takes values it can't list: never isn't finite",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.stdout).toContain(
        "\ntla-ts checks 1 of the 2 functions that partial.ts exports: the lines above say why it calls none of the others\nFinished in ",
      );
    });

    it("counts the async and generator exports among those it calls none of", () => {
      const result = check(
        "mixed.ts",
        "export const flip = (flag: boolean) => !flag;\nexport function* count(limit: 0 | 1) {\n  yield limit;\n}\nexport async function* stream(limit: 0 | 1) {\n  yield limit;\n}\n",
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no count: it is a generator\ntla-ts calls no stream: it is an async generator\n",
      );
      expect(result.stdout).toContain(
        "\ntla-ts checks 1 of the 3 functions that mixed.ts exports: the lines above say why it calls none of the others\nFinished in ",
      );
    });

    it("counts nothing where it calls every export", () => {
      const result = check(
        "whole.ts",
        "export const flip = (flag: boolean) => !flag;\nexport const same = (flag: boolean) => flag;\n",
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).not.toContain("tla-ts checks ");
      expect(result.stdout).not.toContain("tla-ts calls no ");
    });
  });

  it.each([
    ['throw new RangeError("too big")', '["too big"]'],
    ["return 0", "[]"],
  ])(
    "agrees with Node where an export aliases a bound static method that runs %s on 2",
    (big, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "codec.ts"),
        `export default class Codec {\n  static defaultInstance = new Codec();\n  encode(value: 0 | 1 | 2): number {\n    if (value === 2) ${big};\n    return value + 1;\n  }\n  static encode = Codec.defaultInstance.encode.bind(Codec.defaultInstance);\n}\nexport const encode = Codec.encode;\nexport const PI = Math.PI;\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const codec = await import(${JSON.stringify(pathToFileURL(join(directory, "codec.ts")).href)});\nconst thrown = new Set();\nfor (const value of [0, 1, 2]) {\n  try {\n    codec.encode(value);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "codec.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls encode by its type's signature (value: 0 | 1 | 2): number\n",
      );
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "encode throws: too big",
      );
    },
  );

  it.each([
    ['x === 2 || y === "b"', "[]"],
    ['y === "a"', '["thrown"]'],
  ])("agrees with Node where an overloaded export throws on %s", (thrownWhere, thrown) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "pick.ts"),
      `export function pick(x: 1): number;\nexport function pick(x: 1, y: "a"): number;\nexport function pick(x: 1 | 2, y?: "a" | "b"): number {\n  if (${thrownWhere}) throw new Error("thrown");\n  return x;\n}\n`,
    );
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { pick } = await import(${JSON.stringify(pathToFileURL(join(directory, "pick.ts")).href)});\nconst thrown = new Set();\nfor (const call of [() => pick(1), () => pick(1, "a")]) {\n  try {\n    call();\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(node.stdout.trim()).toBe(thrown);
    const result = runCli(directory, ["-strictThrows", "pick.ts"]);
    expect(result.stdout).toContain(
      'tla-ts calls pick by its signature (x: 1, y: "a"): number, of 2, which takes the most parameters\n',
    );
    expect(result.status).toBe(thrown === "[]" ? 0 : 10);
    expect(result.stdout).toContain(
      thrown === "[]" ? "No error has been found" : "pick throws: thrown",
    );
  });

  it.each([
    ["pattern !== undefined", "[]"],
    ["bound === 1", '["thrown"]'],
  ])(
    "agrees with Node where an export throws on %s, leaving out an optional parameter whose values tla-ts can't list",
    (thrownWhere, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "bound.ts"),
        `export const isAbove = (bound: 0 | 1, pattern?: RegExp) => {\n  if (${thrownWhere}) throw new Error("thrown");\n  return bound;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { isAbove } = await import(${JSON.stringify(pathToFileURL(join(directory, "bound.ts")).href)});\nconst thrown = new Set();\nfor (const bound of [0, 1]) {\n  try {\n    isAbove(bound);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "bound.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls isAbove without pattern: its parameter pattern is a union with an object with methods, whose values tla-ts can't list\n",
      );
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "isAbove throws: thrown",
      );
    },
  );

  it.each([
    ["fs.length > 1", "[]"],
    ["fs.length === 1 && fs[0](a) === 1", '["thrown"]'],
  ])(
    "agrees with Node where an overloaded export with a rest implementation throws where %s",
    (thrownWhere, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "apply.ts"),
        `export function apply(a: 0 | 1): number;\nexport function apply(a: 0 | 1, f: (value: 0 | 1) => 0 | 1): number;\nexport function apply(a: 0 | 1, ...fs: Array<(value: 0 | 1) => 0 | 1>): number {\n  if (${thrownWhere}) throw new Error("thrown");\n  return a;\n}\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { apply } = await import(${JSON.stringify(pathToFileURL(join(directory, "apply.ts")).href)});\nconst thrown = new Set();\nconst tables = [[0, 0], [0, 1], [1, 0], [1, 1]].map((row) => (value) => row[value]);\nfor (const a of [0, 1]) {\n  for (const call of [() => apply(a), ...tables.map((table) => () => apply(a, table))]) {\n    try {\n      call();\n    } catch (error) {\n      thrown.add(error.message);\n    }\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "apply.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls apply by its signature (a: 0 | 1, f: (value: 0 | 1) => 0 | 1): number, of 2, which takes the most parameters",
      );
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "apply throws: thrown",
      );
    },
  );

  it("agrees with Node where a constructor's rest parameter needs an element", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "pair.ts"),
      `export interface Pair {\n  readonly items: ReadonlyArray<0 | 1>;\n  readonly size: () => number;\n}\nconst create = (items: ReadonlyArray<0 | 1>): Pair => ({ items, size: () => items.length });\nexport const of = (a: 0 | 1): Pair => create([a]);\nexport const make = <As extends readonly [0 | 1, ...Array<0 | 1>]>(...as: As): Pair => create(as);\nexport const head = (self: Pair): 0 | 1 => {\n  if (self.items.length === 0) throw new Error("empty");\n  return self.items[0];\n};\n`,
    );
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { of, make, head } = await import(${JSON.stringify(pathToFileURL(join(directory, "pair.ts")).href)});\nconst thrown = new Set();\nconst pairs = [of(0), of(1), make(0), make(1), make(0, 1), make(1, 1, 0)];\nfor (const pair of pairs) {\n  try {\n    head(pair);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(node.stdout.trim()).toBe("[]");
    const result = runCli(directory, ["-strictThrows", "pair.ts"]);
    expect(result.stdout).not.toContain("make()");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found");
  });

  it.each([
    [
      "A",
      "body()",
      "function () {\n  return this ?? 0;\n}",
      0,
      'tla-ts calls read with A := {0, 1, 2}; Self := {0, 1, 2}; Box<A> := import("./box.ts").gen(self, body), import("./box.ts").gen(body); callbacks as tables of no argument\n',
    ],
    [
      "Generator<never, A, never>",
      "body().next().value",
      "function* () {\n  return this ?? 0;\n}",
      75,
      "tla-ts calls no read: its parameter box takes values it can't list: unique symbol isn't finite: use a union of literals, or records, tuples, and sets of them\n",
    ],
  ])(
    "calls a constructor whose rest parameter is a union of tuples only with the argument lists TypeScript allows, where its body returns %s",
    (returned, read, value, status, shown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "box.ts"),
        `const TypeId: unique symbol = Symbol.for("Box");\n\nexport interface Box<A> {\n  readonly [TypeId]: typeof TypeId;\n  readonly value: A;\n}\n\nexport type Gen = <Self, A>(\n  ...args: [self: Self, body: (this: Self) => ${returned}] | [body: () => ${returned}]\n) => Box<A>;\n\nexport const gen: Gen = (...args) => {\n  const body = args.length === 1 ? args[0] : args[1].bind(args[0]);\n  return { [TypeId]: TypeId, value: ${read} };\n};\n`,
      );
      writeFileSync(
        join(directory, "read.ts"),
        'import { type Box } from "./box.ts";\n\nexport const read = <A>(box: Box<A>): A => box.value;\n',
      );
      writeFileSync(join(directory, "call.ts"), 'import { gen } from "./box.ts";\n\ngen();\n');
      const program = ts.createProgram([join(directory, "call.ts")], {
        strict: true,
        noEmit: true,
        allowImportingTsExtensions: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
      });
      expect(ts.getPreEmitDiagnostics(program).map((diagnostic) => diagnostic.code)).toEqual([
        2345,
      ]);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { gen } = await import(${JSON.stringify(pathToFileURL(join(directory, "box.ts")).href)});\nconst body = ${value};\nconst results = [];\nfor (const call of [() => gen(body), () => gen(1, body), () => gen()]) {\n  try {\n    results.push(call().value);\n  } catch (error) {\n    results.push(error.message);\n  }\n}\nconsole.log(JSON.stringify(results));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(
        `[0,1,"Cannot read properties of undefined (reading 'bind')"]`,
      );
      const result = runCli(directory, ["-strictThrows", "read.ts"]);
      expect(result.stdout).not.toContain("gen()");
      expect(result.stdout).toContain(shown);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        status === 0
          ? "No error has been found"
          : "tla-ts can't check any export of read.ts: it calls no function that it exports",
      );
    },
  );

  it.each([
    ["export const isEmpty = () => false;\n", 12],
    ["", 0],
  ])(
    "checks a boolean function that a call builds for throws, not as an invariant, beside %j",
    (written, status) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "constants.ts"),
        `const constant =\n  <A>(value: A): (() => A) =>\n  () =>\n    value;\nexport const constFalse: () => boolean = constant(false);\nexport const constTrue = constant(true);\n${written}`,
      );
      const result = runCli(directory, ["constants.ts"]);
      expect(result.stdout).not.toContain("Invariant constFalse");
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        status === 0 ? "No error has been found" : "Invariant isEmpty is violated",
      );
    },
  );

  it.each([
    ["s.length > 2", "[]"],
    ['s === "°C"', '["thrown"]'],
  ])(
    "agrees with Node where an export takes string literals outside ASCII and throws where %s",
    (thrownWhere, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "unit.ts"),
        `export const f = (s: "é" | "°C" | "😀" | "a"): number => {\n  if (${thrownWhere}) throw new Error("thrown");\n  return s.length;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { f } = await import(${JSON.stringify(pathToFileURL(join(directory, "unit.ts")).href)});\nconst thrown = new Set();\nfor (const s of ["é", "°C", "😀", "a"]) {\n  try {\n    f(s);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "unit.ts"]);
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "f throws: thrown",
      );
    },
  );

  it.each([
    ['"string"', "[]"],
    ['"number"', '["thrown"]'],
  ])(
    "agrees with Node where an export of a module without imports reads import.meta's url as a %s",
    (urlType, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "meta.ts"),
        `export const f = (x: 1 | 2): string => {\n  if (typeof import.meta.url !== ${urlType}) throw new Error("thrown");\n  return typeof import.meta.url + x;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { f } = await import(${JSON.stringify(pathToFileURL(join(directory, "meta.ts")).href)});\nconst thrown = new Set();\nfor (const x of [1, 2]) {\n  try {\n    f(x);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "meta.ts"]);
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "f throws: thrown",
      );
    },
  );

  it.each([
    ["object", true],
    ["1 | 2", false],
  ])(
    "names each export it calls no part of as Node imports it, where it takes %s",
    (type, isUnlisted) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "names.ts"),
        `export const $ = (s: ${type}): number => 1;\nexport const $$ = (s: ${type}): number => 2;\nexport const f = (s: ${type}): number => 3;\nexport const café = (s: ${type}): number => 4;\nexport const $gen = function* (s: ${type}) {\n  yield 5;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          'console.log(JSON.stringify(Object.keys(await import("./names.ts"))));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const exported: string[] = JSON.parse(node.stdout);
      const result = runCli(directory, ["names.ts"]);
      expect((result.stdout.match(/(?<=^tla-ts calls no )\S+(?=:)/gm) ?? []).toSorted()).toEqual(
        isUnlisted ? exported.toSorted() : ["$gen"],
      );
    },
  );

  it.each(["!==", "==="])(
    "names an invariant of a module without state that Node finds false, where it compares %s",
    (operator) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "deno.ts"),
        `export const isDeno = () => typeof Deno ${operator} "undefined";\n`,
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", 'console.log((await import("./deno.ts")).isDeno());'],
        { cwd: directory, encoding: "utf8" },
      );
      const result = runCli(directory, ["deno.ts"]);
      expect(result.status).toBe(node.stdout.trim() === "true" ? 0 : 12);
      expect(result.stdout).toContain(
        node.stdout.trim() === "true"
          ? "No error has been found"
          : "Error: Invariant isDeno is violated by the initial state:",
      );
    },
  );

  describe("names the kind of each parameter that it can't list the values of", () => {
    const getModel = (check: string) =>
      `class Box {\n  size = 1;\n}\ninterface Shape {\n  name: string;\n  area(): number;\n}\ninterface Store {\n  name: string;\n  load(key: object): object;\n}\nconst count = [1, 2].length;\nexport const isSmall = () => ${check};\nexport const identity = <T,>(value: T) => value;\nexport const apply = (transform: (value: number) => number) => transform(count);\nexport const measure = (shape: Shape) => shape.area();\nexport const fetch = (store: Store) => store.load({});\nexport const open = (box: Box) => box.size;\nexport const name = (store: Store | undefined) => store?.name;\nexport const echo = (value: unknown) => value;\nexport const loose = (value) => value;\nexport const either = (value: string | number) => value;\nexport const mixed = (value: bigint | number) => value;\nexport const literal = (value: "a" | 1) => value;\nexport const settle = <T,>(thenable: PromiseLike<T>) => thenable;\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "kinds.ts"), getModel("count <= 2"));
      expect(runNode(directory, "kinds.ts").status).toBe(0);
      const result = runCli(directory, ["kinds.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      for (const note of [
        "fetch: its parameter store is an object with methods",
        "open: its parameter box is an instance of a class",
        "name: its parameter store is a union with an object with methods",
        "loose: its parameter value is any, as an untyped parameter is",
        "settle: its parameter thenable is an object with methods",
      ])
        expect(result.stdout).toContain(`tla-ts calls no ${note}, whose values tla-ts can't list`);
      expect(result.stdout).toContain("tla-ts calls identity with T := {0, 1, 2}\n");
      expect(result.stdout).toContain(
        'tla-ts calls echo with unknown := undefined, null, 0, "", true, {}, []\n',
      );
      expect(result.stdout).toContain(
        "tla-ts calls measure with methods as tables of no argument\n",
      );
      expect(result.stdout).toContain(
        "tla-ts calls no apply: its parameters make 823,543 argument lists with callbacks as tables of their first argument",
      );
      expect(result.stdout).toContain(
        "tla-ts calls no literal: its parameter value is a union of string and number, whose values TLC can't compare",
      );
      expect(result.stdout).not.toContain("tla-ts calls no either");
      expect(result.stdout).not.toContain("tla-ts calls no mixed");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "kinds.ts"), getModel("count < 2"));
      const result = runCli(directory, ["kinds.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain("Error: Invariant isSmall is violated by the initial state:");
      expect(result.stdout).not.toContain("The invariant of isSmall is equal to FALSE");
    });
  });

  const getNodeThrows = (directory: string, inputs: string, name = "check") =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)});\nconst thrown = new Set();\nfor (const input of ${inputs}) {\n  try {\n    model.${name}(input);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
      ],
      { cwd: directory, encoding: "utf8" },
    ).stdout.trim();

  describe("calls a Date parameter with the dates at Date's boundaries", () => {
    const dates = [
      "Invalid Date",
      "-271821-04-20T00:00:00.000Z",
      "1969-12-31T23:59:59.999Z",
      "1970-01-01T00:00:00.000Z",
      "2024-02-29T12:30:45.678Z",
      "+275760-09-13T00:00:00.000Z",
    ];
    const announced = `tla-ts calls check with Date := ${dates.map((date) => `new Date(${JSON.stringify(date)})`).join(", ")}\n`;

    it.each([
      ["Number.isNaN(date.getTime())", '["Invalid time value"]'],
      ["date.getTime() >= 8.64e15", '["Invalid time value"]'],
      ["date.getTime() > 8.64e15", "[]"],
    ])("agrees with Node where check throws on %s", (condition, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const check = (date: Date) => {\n  if (${condition}) throw new RangeError("Invalid time value");\n  return date.getUTCFullYear();\n};\n`,
      );
      expect(
        getNodeThrows(directory, `${JSON.stringify(dates)}.map((date) => new Date(date))`),
      ).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.stdout).toContain(announced);
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "check throws: Invalid time value",
      );
    });

    it.each([
      ["Date | number | string", '["Invalid time value"]'],
      ["Date | number", '["Invalid time value"]'],
      ["number | string", '["Invalid time value"]'],
      ["number | bigint", "[]"],
    ])("agrees with Node on a union %s", (union, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const check = (value: ${union}) => {\n  const date = new Date(typeof value === "bigint" ? Number(value) : value);\n  if (Number.isNaN(date.getTime())) throw new RangeError("Invalid time value");\n  return date.getTime();\n};\n`,
      );
      const members = union.split(" | ");
      const inputs = [
        ...(members.includes("Date")
          ? dates.map((date) => `new Date(${JSON.stringify(date)})`)
          : []),
        ...(members.includes("number") ? ["-3", "-2", "-1", "0", "1", "2", "3"] : []),
        ...(members.includes("string") ? ['""', '"a"', '"b"'] : []),
        ...(members.includes("bigint") ? ["-3n", "-2n", "-1n", "0n", "1n", "2n", "3n"] : []),
      ];
      expect(getNodeThrows(directory, `[${inputs.join(", ")}]`)).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.stdout).not.toContain("tla-ts calls no check");
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "check throws: Invalid time value",
      );
    });

    it("builds the dates with the global Date where the module exports its own Date", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const Date = 1;\nexport const check = (date: globalThis.Date) => {\n  if (Number.isNaN(date.getTime())) throw new RangeError("Invalid time value");\n  return date.getTime();\n};\n`,
      );
      expect(
        getNodeThrows(
          directory,
          `${JSON.stringify(dates)}.map((date) => new globalThis.Date(date))`,
        ),
      ).toBe('["Invalid time value"]');
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.stdout).toContain(announced);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain("check throws: Invalid time value");
    });

    it("lists no Date that a file augments", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `declare global {\n  interface Date {\n    zone?: string;\n  }\n}\nexport const check = (date: Date) => date.zone;\n`,
      );
      expect(runCli(directory, ["model.ts"]).stdout).toContain(
        "tla-ts calls no check: its parameter date is an object with methods, whose values tla-ts can't list",
      );
    });
  });

  describe("formats a date in the time zone that the program names on a host in another one", () => {
    const COMPUTED = "[1, 2, 4].reduce((total, value) => total * 60 + value, 0) * 1000";
    const run = (source: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "date.ts"), source);
      const options = {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, TZ: "America/Los_Angeles" },
      } as const;
      return {
        node: spawnSync(process.execPath, ["date.ts"], options),
        cli: spawnSync(process.execPath, [DIST_CLI, "date.ts"], options),
      };
    };

    it.each([
      ['new Intl.DateTimeFormat("de", { timeZone: "UTC" }).format(4000)', "1.1.1970"],
      [`new Intl.DateTimeFormat("de", { timeZone: "UTC" }).format(${COMPUTED})`, "1.1.1970"],
      [
        'new Intl.DateTimeFormat("de", { timeZone: "Asia/Tokyo", hour: "numeric" }).formatRange(0, 7200000)',
        "09–11 Uhr",
      ],
      [
        `new Intl.DateTimeFormat("de", { timeZone: "Asia/Tokyo", hour: "numeric" }).formatRange(0, ${COMPUTED})`,
        "09–10 Uhr",
      ],
      ['new Date(4000).toLocaleDateString("de", { timeZone: "UTC" })', "1.1.1970"],
      [`new Date(${COMPUTED}).toLocaleDateString("de", { timeZone: "UTC" })`, "1.1.1970"],
    ])("agrees with Node on %s and on the throw of its text", (expression, expected) => {
      const getSource = (operator: string) =>
        `const text = ${expression};\nif (text ${operator} ${JSON.stringify(expected)}) throw new Error(text);\n`;
      const passing = run(getSource("!=="));
      expect(passing.node.status).toBe(0);
      expect(getExit(passing.cli)).toEqual([0, ""]);
      const failing = run(getSource("==="));
      expect(failing.node.stderr).toContain(`Error: ${expected}`);
      expect(failing.cli.stderr).toContain(`Error: ${expected}`);
    });

    it.each([
      'new Intl.DateTimeFormat("de").format(4000)',
      `new Intl.DateTimeFormat("de").format(${COMPUTED})`,
      'new Date(4000).toLocaleDateString("de")',
      "new Date(4000).getHours()",
    ])("stops at %s, which reads the host's own time zone", (expression) => {
      const result = run(`const text = String(${expression});\nif (text === "") throw text;\n`);
      expect(result.node.status).toBe(0);
      expect(result.cli.status).toBe(75);
      expect(result.cli.stdout + result.cli.stderr).toContain(
        "tla-ts can't tell the host's local time, whose time zone isn't UTC. Set TZ=UTC to check the program in UTC",
      );
    });
  });

  describe("calls an AbortSignal parameter with a signal that never aborts and one that has", () => {
    it.each([
      [
        "signal.reason.name",
        [],
        "[\"Cannot read properties of undefined (reading 'name')\"]",
        10,
        "check throws: TypeError: Cannot read properties of undefined (reading 'name')",
      ],
      [
        'signal.aborted ? String(signal.reason) : "live"',
        ["-strictThrows"],
        "[]",
        0,
        "No error has been found",
      ],
      ["signal.throwIfAborted()", ["-strictThrows"], "[null]", 10, "check throws: aborted"],
      ["signal.throwIfAborted()", [], "[null]", 0, '"check throws (not a violation): aborted"'],
    ])("agrees with Node where check runs %s with %j", (body, flags, thrown, status, line) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `/// <reference lib="dom" />\nexport const check = (signal: AbortSignal) => ${body};\n`,
      );
      expect(getNodeThrows(directory, '[AbortSignal.any([]), AbortSignal.abort("aborted")]')).toBe(
        thrown,
      );
      const result = runCli(directory, [...flags, "model.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls check with AbortSignal := AbortSignal.any([]), AbortSignal.abort("aborted")\n',
      );
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(line);
    });
  });

  it.each([
    [
      "is empty",
      "  interface AbortSignal {}\n",
      "tla-ts calls no isMissing: its parameter signal takes values it can't list: AbortSignal isn't finite",
    ],
    [
      "has no static any",
      "  interface AbortSignal {\n    readonly aborted: boolean;\n    throwIfAborted(): void;\n  }\n  var AbortSignal: { new (): AbortSignal; abort(reason?: any): AbortSignal };\n",
      "tla-ts calls isMissing with methods as tables of no argument\n",
    ],
  ])("treats an AbortSignal type that %s as any other interface", (_name, declared, note) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "globals.d.ts"), `export {};\ndeclare global {\n${declared}}\n`);
    writeFileSync(
      join(directory, "model.ts"),
      `import type {} from "./globals.d.ts";
export const isMissing = (signal: AbortSignal) => signal === undefined;
export const isOff = (value: boolean) => !value;
`,
    );
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain(note);
    expect(result.stdout).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it("builds an argument's options without an AbortSignal and still calls an AbortSignal parameter with both", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "task.ts"),
      `/// <reference lib="dom" />
export class Task {
  readonly state: string;
  constructor(options?: { readonly signal?: AbortSignal | undefined }) {
    this.state = options?.signal?.aborted === true ? "aborted" : "live";
  }
  getState() {
    return this.state;
  }
}
`,
    );
    writeFileSync(
      join(directory, "model.ts"),
      `/// <reference lib="dom" />
import { Task } from "./task.ts";
export const run = (task: Task) => task.getState();
export const check = (signal: AbortSignal) => {
  if (signal.aborted) throw new Error(new Task({ signal }).getState());
};
`,
    );
    expect(getNodeThrows(directory, '[AbortSignal.any([]), AbortSignal.abort("aborted")]')).toBe(
      '["aborted"]',
    );
    const result = runCli(directory, ["-strictThrows", "model.ts"]);
    expect(result.stdout).toContain("tla-ts calls run with Task := new Task()\n");
    expect(result.stdout).toContain(
      'tla-ts calls check with AbortSignal := AbortSignal.any([]), AbortSignal.abort("aborted")\n',
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain("check throws: aborted");
  });

  describe("lists a record's numbers from fewer values where the record has more than TLC lists", () => {
    const fields =
      "  a: number;\n  b: number;\n  c: number;\n  d: number;\n  e: number;\n  f: number;\n  g?: number;\n";

    it.each([
      ['throw new RangeError("both -1")', '["both -1"]'],
      ["return 0", "[]"],
    ])("agrees with Node where check runs %s once two fields are -1", (handled, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export interface Span {\n${fields}}\nexport const check = (span: Span) => {\n  if (span.a === -1 && span.b === -1) ${handled};\n  return span.a + span.b + span.c + span.d + span.e + span.f + (span.g ?? 0);\n};\n`,
      );
      expect(
        getNodeThrows(
          directory,
          `["a", "b", "c", "d", "e", "f"].reduce((spans, key) => spans.flatMap((span) => [-1, 0, 1].map((value) => ({ ...span, [key]: value }))), [{}]).flatMap((span) => [span, { ...span, g: undefined }, ...[-1, 0, 1].map((value) => ({ ...span, g: value }))])`,
        ),
      ).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.stdout).toContain("tla-ts calls check with numbers in Span as -1..1\n");
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "check throws: both -1",
      );
    });

    it("stops with the count where numbers as 0..1 still give more values than TLC lists", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export interface Wide {\n${Array.from({ length: 20 }, (_value, index) => `  f${index}: number;\n`).join("")}}\nexport const check = (wide: Wide) => wide.f0;\n`,
      );
      const result = runCli(directory, ["model.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts calls no check: its parameter wide takes values it can't list: Wide isn't finite: it has 1,048,576 values with numbers as 0..1, more than the 1,000,000 TLC lists\n",
      );
    });
  });

  it.skip("checks a script", () => {
    const directory = copyFixtures("passing");
    const result = runCli(directory, ["script.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    writeFileSync(
      join(directory, "wrong.ts"),
      readFileSync(join(directory, "script.ts"), "utf8").replace("!== 6", "!== 7"),
    );
    const wrong = runCli(directory, ["wrong.ts"]);
    expect(getExit(wrong)).toEqual(getExit(runNode(directory, "wrong.ts")));
    expect(wrong.status).toBe(1);
  });

  // Node exits with 0 once the jobs run out, though a promise is still pending.
  describe("writes every entry of a Map to -dumpTrace json", () => {
    it.each([
      ["NaN alone", "[[NaN, 1]]", { NaN: 1 }],
      ["NaN and another string", '[[NaN, 1], ["a", 2]]', { NaN: 1, a: 2 }],
      ["NaN and its text", '[[NaN, 1], ["NaN", 2]]', "Map(2) { NaN => 1, 'NaN' => 2 }"],
    ])("with the keys %s", (_keys, entries, dumped) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "seen.ts"),
        `const entries: [unknown, number][] = ${entries};
const seen = new Map<unknown, number>();
export const fill = () => {
  for (const [key, value] of entries) seen.set(key, value);
};
export const isEmpty = () => seen.size === 0;
`,
      );
      expect(runCli(directory, ["-dumpTrace", "json", "seen.json", "seen.ts"]).status).toBe(12);
      const trace = JSON.parse(readFileSync(join(directory, "seen.json"), "utf8"));
      expect(trace.counterexample.state.at(-1)[1].seen).toEqual(dumped);
    });
  });

  it("succeeds where a script runs to its end with a promise pending, as Node does", () => {
    const directory = copyFixtures("passing");
    const script =
      "const box = { count: 0 };\nconst pending = new Promise<void>(() => {});\npending.then(() => {\n  box.count = 1;\n});\nbox.count = 2;\n";
    writeFileSync(join(directory, "pending.ts"), script);
    const result = runCli(directory, ["pending.ts"]);
    expect([result.status, result.stderr]).toEqual([0, ""]);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    writeFileSync(join(directory, "awaited.ts"), `${script}await pending;\n`);
    expect(runCli(directory, ["awaited.ts"]).status).toBe(13);
  });

  it("exits with Node's warning where a script's top-level await never settles", () => {
    const directory = copyFixtures("passing");
    const script =
      "let count = 0;\nif (count === 0) {\n  await new Promise(() => {});\n  count = 1;\n}\n";
    writeFileSync(join(directory, "stuck.ts"), script);
    const result = runCli(directory, ["stuck.ts"]);
    expect([result.status, result.stderr]).toEqual([
      13,
      `Warning: Detected unsettled top-level await at ${pathToFileURL(join(realpathSync(directory), "stuck.ts")).href}:3\n  await new Promise(() => {});\n  ^\n\n\n\n`,
    ]);
    writeFileSync(
      join(directory, "settled.ts"),
      script.replace("new Promise(() => {})", "Promise.resolve()"),
    );
    const settled = runCli(directory, ["settled.ts"]);
    expect([settled.status, settled.stderr]).toEqual([0, ""]);
  });

  it.each([
    ["a primitive", "throw 42;\n", "try {\n  throw 42;\n} catch {}\n"],
    [
      "a primitive in a function",
      'const fail = () => {\n  throw "in";\n};\nfail();\n',
      'const fail = () => {\n  throw "in";\n};\ntry {\n  fail();\n} catch {}\n',
    ],
    [
      "a primitive in an ES module",
      'await Promise.resolve();\nthrow "after";\n',
      'await Promise.resolve();\ntry {\n  throw "after";\n} catch {}\n',
    ],
    [
      "a rejection with a string",
      'Promise.reject("no");\n',
      'Promise.reject("no").catch(() => {});\n',
    ],
    [
      "a rejection with undefined",
      "Promise.reject(undefined);\n",
      "Promise.reject(undefined).catch(() => {});\n",
    ],
    [
      "an error of a subclass that names itself",
      'class Oops extends Error {}\nclass Named extends Oops {\n  name = "Custom";\n}\nthrow new Named("named");\n',
      'class Oops extends Error {}\nclass Named extends Oops {\n  name = "Custom";\n}\ntry {\n  throw new Named("named");\n} catch {}\n',
    ],
    [
      "an error that a function makes and a script throws",
      'const make = (n: number) => new TypeError("made " + n);\nlet n = 2;\n\tif (n > 1) throw make(n);\n',
      'const make = (n: number) => new TypeError("made " + n);\nlet n = 2;\nif (n > 2) throw make(n);\n',
    ],
    [
      "an error that a promise rejects with",
      'const fail = async () => {\n  throw new Error("in");\n};\nfail();\n',
      'const fail = async () => {\n  throw new Error("in");\n};\nfail().catch(() => {});\n',
    ],
    [
      "a throw in an async function",
      "const fail = async () => {\n  throw 1;\n};\nfail();\n",
      "const fail = async () => {\n  throw 1;\n};\nfail().catch(() => {});\n",
    ],
    [
      "an error that JSON.parse throws",
      "JSON.parse('{\"a\": }');\n",
      "try {\n  JSON.parse('{\"a\": }');\n} catch {}\n",
    ],
    [
      "an error that JSON.parse throws on a later line of a long text",
      'const text = "[1,\\n 2,\\n\\t\\tx, 3, 4, 5, 6, 7, 8, 9]";\nJSON.parse(text);\n',
      'const text = "[1,\\n 2,\\n\\t\\t1, 3, 4, 5, 6, 7, 8, 9]";\nJSON.parse(text);\n',
    ],
    [
      "an error that JSON.parse throws at the end of its text",
      'JSON.parse("[1, 2");\n',
      'JSON.parse("[1, 2]");\n',
    ],
    [
      "an error of JSON.parse that a promise rejects with",
      'const parse = async (text: string) => JSON.parse(text);\nparse("tru");\n',
      'const parse = async (text: string) => JSON.parse(text);\nparse("tru").catch(() => {});\n',
    ],
    [
      "an error whose JSON.parse message holds a carriage return",
      'JSON.parse("[1,\\r\\n x]");\n',
      'JSON.parse("[1,\\r\\n 2]");\n',
    ],
    [
      "an error whose JSON.parse message holds a form feed",
      'JSON.parse("[\\f]");\n',
      'JSON.parse("[1]");\n',
    ],
  ])(
    "exits with Node's code and stderr where a script leaves %s uncaught",
    (_value, script, caught) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "uncaught.ts"), script);
      const result = runCli(directory, ["uncaught.ts"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "uncaught.ts")));
      expect(result.status).toBe(1);
      writeFileSync(join(directory, "caught.ts"), caught);
      expect(getExit(runCli(directory, ["caught.ts"]))).toEqual([0, ""]);
    },
  );

  describe("marks the objects of a startup table without building their records", () => {
    const getSource = (most: number) => `export class Box {
  readonly v: 0 | 1;
  readonly label: string;
  constructor(v: 0 | 1) {
    this.v = v;
    this.label = "b" + v;
    Object.defineProperty(this, "hidden", { value: [v], enumerable: false });
  }
}
export const measure = (box: Box) => {
  const size = box.v * 2 + box.label.length;
  if (size > ${most}) throw new RangeError("size " + size);
  return size;
};
`;

    it.each(["none", "stack", "unpack"])(
      "keeps the result of each call on the same pair of boxes when %s throws",
      (throwing) => {
        const directory = copyFixtures("passing");
        const getCall = (name: string) =>
          `export const ${name} = (left: Box, right: Box) => {\n  if (${name === throwing} && left.v === 1 && right.v === 0) throw new Error("${name} " + left.label + right.label);\n  return left.v + right.v;\n};\n`;
        writeFileSync(
          join(directory, "model.ts"),
          getSource(4) + ["stack", "carry", "unpack"].map(getCall).join(""),
        );
        writeFileSync(
          join(directory, "calls.ts"),
          'import { Box, stack, carry, unpack } from "./model.ts";\nconst left = new Box(1);\nconst right = new Box(0);\nconsole.log(stack(left, right), carry(left, right), unpack(left, right));\n',
        );
        const node = runNode(directory, "calls.ts");
        const result = runCli(directory, ["-strictThrows", "model.ts"]);
        if (throwing === "none") {
          expect(node.status).toBe(0);
          expect(node.stdout).toBe("1 1 1\n");
          expect(result.status).toBe(0);
          expect(result.stdout).toContain("No error has been found.");
          return;
        }
        expect(node.status).toBe(1);
        expect(node.stderr).toContain(`Error: ${throwing} b1b0`);
        expect(result.status).toBe(10);
        expect(result.stdout).toContain(`"${throwing} throws: ${throwing} b1b0"`);
      },
    );

    const runMode = (directory: string, mode: string) =>
      spawnSync(process.execPath, [DIST_CLI, "-strictThrows", "model.ts"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, TLA_TS_STEP_ENGINE: mode },
      });
    const getReport = (result: ReturnType<typeof runMode>) =>
      result.stdout
        .split("\n")
        .filter((line) => !/seed|pid|Starting|Finished|at \(20/.test(line))
        .join("\n");

    it.each([
      [3, "size 4"],
      [4, "fits"],
    ])("agrees with Node and JS.tla where a size must stay at most %s", (most, expected) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.ts"), getSource(most));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); try { model.measure(new model.Box(0)); model.measure(new model.Box(1)); console.log("fits"); } catch (error) { console.log(error.message); }`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(expected);
      const native = runMode(directory, "differential");
      const off = runMode(directory, "off");
      expect(native.stderr).toBe("");
      expect(native.status).toBe(expected === "fits" ? 0 : 10);
      expect(native.stdout).toContain(
        expected === "fits" ? "No error has been found" : "measure throws: size 4",
      );
      expect(getReport(native)).toBe(getReport(off));
    });
  });

  describe("checks no export of a module whose exported functions it calls none of", () => {
    const getModule = (expected: number) =>
      `export const apply = (f: (value: unknown) => value is number) => f(0);\nconst total = [1].length;\nif (total !== ${expected}) throw new RangeError("total " + total);\n`;

    it("exits with Node's code and stderr where the module throws", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "uncaught.ts"), getModule(2));
      const result = runCli(directory, ["uncaught.ts"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "uncaught.ts")));
      expect(result.status).toBe(1);
    });

    it("says that it checks no export where Node runs the module", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "caught.ts"), getModule(1));
      expect(runNode(directory, "caught.ts").status).toBe(0);
      const result = runCli(directory, ["caught.ts"]);
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no apply: its parameter f takes values it can't list: (value: unknown) => value is number isn't finite: a callback's table takes only primitives as its first argument",
      );
      expect(result.stdout).toContain(
        "tla-ts can't check any export of caught.ts: it calls no function that it exports, for the reasons above\nFinished in ",
      );
      expect(result.stdout).not.toContain("No error has been found");
    });
  });

  it.skip.each([
    [
      "an error",
      'const total = [1].length;\nif (total !== 2) throw new RangeError("total " + total);\n',
      'const total = [1].length;\nif (total !== 1) throw new RangeError("total " + total);\n',
    ],
    [
      "an error without a message",
      "throw new Error();\n",
      "try {\n  throw new Error();\n} catch {}\n",
    ],
    [
      "an error of a subclass",
      'class Oops extends Error {}\nthrow new Oops("oops");\n',
      'class Oops extends Error {}\ntry {\n  throw new Oops("oops");\n} catch {}\n',
    ],
    [
      "an error in a function",
      'const fail = () => {\n  throw new TypeError("in");\n};\nfail();\n',
      'const fail = () => {\n  throw new TypeError("in");\n};\ntry {\n  fail();\n} catch {}\n',
    ],
    [
      "an error in an ES module",
      'await Promise.resolve();\nthrow new Error("after");\n',
      'await Promise.resolve();\ntry {\n  throw new Error("after");\n} catch {}\n',
    ],
  ])(
    "exits with Node's code and stderr where a script leaves %s uncaught",
    (_value, script, caught) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "uncaught.ts"), script);
      const result = runCli(directory, ["uncaught.ts"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "uncaught.ts")));
      expect(result.status).toBe(1);
      writeFileSync(join(directory, "caught.ts"), caught);
      expect(getExit(runCli(directory, ["caught.ts"]))).toEqual([0, ""]);
    },
  );

  it("exits with TLC's code where an action throws what nothing catches, with -strictThrows", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "action.ts"),
      'let count = 0;\n\nexport const step = () => {\n  if (count === 1) throw new Error("one");\n  count = 1;\n};\n',
    );
    const result = runCli(directory, ["-strictThrows", "action.ts"]);
    expect([result.status, result.stderr]).toEqual([14, ""]);
    expect(result.stdout).toContain(
      'the second argument was:\n"step throws: one (arguments <<>>, at action.ts:3)"',
    );
  });

  describe.each([
    ["a timer", "setTimeout(() => {\n    ticks += 1;\n    THROW\n  }, 0);"],
    ["an immediate", "setImmediate(() => {\n    ticks += 1;\n    THROW\n  });"],
    ["a microtask", "queueMicrotask(() => {\n    ticks += 1;\n    THROW\n  });"],
  ])("agrees with Node where %s that an action queues throws", (_value, queued) => {
    const getRun = (thrown: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "tick.ts"),
        `let ticks = 0;\n\nexport const start = () => {\n  if (ticks > 0) return;\n  ${queued.replace("THROW", thrown)}\n};\n\nexport const counted = () => ticks <= 1;\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "tick.ts")).href)});\ntry {\n  model.start();\n} catch {}\n`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      return { node, cli: runCli(directory, ["tick.ts"]) };
    };

    it("stops without -strictThrows, as nothing catches the throw and Node exits", () => {
      const result = getRun('throw new Error("tick");');
      expect(result.node.status).toBe(1);
      expect(result.node.stderr).toContain("Error: tick");
      expect([result.cli.status, result.cli.stderr]).toEqual([14, ""]);
      expect(result.cli.stdout).toContain(
        'the second argument was:\n"start throws: tick (arguments <<>>, at tick.ts:3)"',
      );
    });

    it("passes where the callback doesn't throw", () => {
      const result = getRun("");
      expect(getExit(result.node)).toEqual([0, ""]);
      expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.cli.status).toBe(0);
    });
  });

  it.skip("reads names that a module re-exports", () => {
    const result = runCli(copyFixtures("project"), ["relay.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("4 distinct states found");
  });

  it("fails as Node does at a module that re-exports from a file that Node doesn't find", () => {
    const directory = copyFixtures("project");
    const node = runNode(directory, "barrel.ts");
    expect(node.stderr).toContain("ERR_MODULE_NOT_FOUND");
    expect(getExit(runCli(directory, ["barrel.ts"]))).toEqual(getExit(node));
  });
  describe("checks an untyped export only on its program's own literal calls", () => {
    const writePackage = (files: Record<string, string>) => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "test"));
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "lib.js"),
        "export function shout(text, times) {\n  return text.toUpperCase().repeat(times);\n}\n",
      );
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      return directory;
    };

    it.each([
      ['"low"', 0],
      ["5", 10],
    ])("agrees with Node where an aliased call passes %s", (argument, status) => {
      const directory = writePackage({
        "again.js": 'export { shout as yell } from "./lib.js";\n',
        "test/shout.js": `import { shout as loud } from "../lib.js";\nimport { yell } from "../again.js";\nconsole.log(loud("hi", 2));\nconsole.log(yell(${argument}, -0));\n`,
      });
      const node = runNode(directory, "test/shout.js");
      expect(node.status).toBe(status === 0 ? 0 : 1);
      if (status !== 0)
        expect(node.stderr).toContain("TypeError: text.toUpperCase is not a function");
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        "tla-ts calls shout only on the program's own literal calls, as its parameter text is any, as an untyped parameter is: test/shout.js:3, test/shout.js:4\n",
      );
      expect(result.stdout).toContain(
        status === 0
          ? "tla-ts checks 1 of the 1 functions that lib.js exports: the lines above say which 1 it calls only on the program's own literal calls\n"
          : "shout throws: TypeError: text.toUpperCase is not a function",
      );
    });

    const CONDITION = '"the program makes this call only behind a condition: test/shout.js:3"\n';

    it.each([
      "if (isReady) shout(5);",
      "isReady ? shout(5) : undefined;",
      "isReady && shout(5);",
      "while (isReady) shout(5);",
      "for (const _entry of []) shout(5);",
      "switch (isReady) { case true: shout(5); }",
      "try { run(); } catch { shout(5); }",
      "if (!isReady) return; shout(5);",
      "isReady?.run(shout(5));",
      "const read = (text = shout(5)) => text; read(1);",
    ])("says that the program makes a call only behind a condition, in %s", (statement) => {
      const directory = writePackage({
        "test/shout.js": `import { shout } from "../lib.js";\nexport const run = (isReady) => {\n  ${statement}\n};\n`,
      });
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`at |-> "lib.js:1"]\n${CONDITION}`);
    });

    it.each([
      "shout(5);",
      "if (shout(5)) run();",
      "[1].map(() => shout(5));",
      "const read = () => { return 1; }; shout(5);",
      "while (true) shout(5);",
      "for (;;) shout(5);",
      "class Reader { text = shout(5); }",
      "if (isReady) shout(5); shout(5);",
      "shout(5); if (isReady) shout(5);",
    ])("doesn't say so for the call in %s", (statement) => {
      const directory = writePackage({
        "test/shout.js": `import { shout } from "../lib.js";\nexport const run = () => {\n  ${statement}\n};\n`,
      });
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(10);
      expect(result.stdout).not.toContain("behind a condition");
    });

    it.each([
      ["if (isReady) shout(5);", "shout(5);", false],
      ["shout(5);", "if (isReady) shout(5);", false],
      ["if (isReady) shout(5);", "if (isReady) shout(5);", true],
    ])("compares equal calls in two files, %s and %s", (first, second, isNoted) => {
      const getFile = (statement: string) =>
        `import { shout } from "../lib.js";\nexport const run = (isReady) => {\n  ${statement}\n};\n`;
      const directory = writePackage({
        "test/first.js": getFile(first),
        "test/second.js": getFile(second),
      });
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(10);
      expect(result.stdout.includes("behind a condition")).toBe(isNoted);
      expect(
        result.stdout.includes('only behind a condition: test/first.js:3, test/second.js:3"\n'),
      ).toBe(isNoted);
    });

    it("says so only for the call that it names", () => {
      const directory = writePackage({
        "test/shout.js":
          'import { shout } from "../lib.js";\nif (process.argv.length > 9) {\n  shout("a", 1);\n}\nshout(5);\n',
      });
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(10);
      expect(result.stdout).not.toContain("behind a condition");
    });

    it("resolves a call through the declaration file beside the export", () => {
      const directory = writePackage({
        "lib.d.ts": "export declare function shout(text: string, times: number): string;\n",
        "test/shout.js": 'import { shout } from "../lib.js";\nshout(5, 1);\n',
      });
      expect(runNode(directory, "test/shout.js").status).toBe(1);
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain("test/shout.js:2\n");
    });

    it("leaves out the calls of a local function of the same name", () => {
      const directory = writePackage({
        "test/shout.js":
          'import { shout as loud } from "../lib.js";\nconst shout = (text) => text;\nshout(5);\nloud("hi", 2);\n',
      });
      expect(runNode(directory, "test/shout.js").status).toBe(0);
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("as an untyped parameter is: test/shout.js:4\n");
    });

    it.each([
      ["", "<<>>"],
      ['"low"', '<<"low">>'],
      ["-3, undefined", "<<-3, Undefined>>"],
      ["[1, 1.5, null], { isLoud: true }", '<<<<1, "1.5", Null>>, [isLoud |-> TRUE]>>'],
      ["{}, []", "<<<<>>, <<>>>>"],
    ])("prints the arguments of a call that passes (%s) and throws", (args, printed) => {
      const directory = writePackage({
        "lib.js":
          "export function call(callback, options) {\n  return callback.missing(options);\n}\n",
        "test/call.js": `import { call } from "../lib.js";\ncall(${args});\n`,
      });
      expect(runNode(directory, "test/call.js").stderr).toContain("TypeError: ");
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`arguments |-> ${printed},`);
    });

    it.each([
      ["", "set"],
      ["5, false", "set(5,FALSE)"],
      ['["low", 1.5], { isLoud: null }', 'set(<<"low", "1.5">>,[isLoud |-> Null])'],
      ['{ "is loud": {} }', 'set(("is loud" :> <<>>))'],
    ])("names a step by the arguments of a call that passes (%s)", (args, label) => {
      const directory = writePackage({
        "lib.js":
          "export function set(value, options) {\n  globalThis.called = true;\n}\nexport const read = () => {\n  if (globalThis.called) undefined.missing;\n};\n",
        "test/set.js": `import { set } from "../lib.js";\nset(${args});\n`,
      });
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(14);
      expect(result.stdout).toContain(`State 2: <${label} line `);
    });

    it.each([
      [["-dump", "dot,actionlabels", "states"], "high", "states.dot", 'label="set(\\"low\\",1)"'],
      [
        ["-simulate", "file=run,num=1", "-depth", "2"],
        "high",
        "run_0_0",
        '\\* <set("low",1) line ',
      ],
      [
        ["-dumpTrace", "json", "trace.json"],
        "low",
        "trace.json",
        '"context":{"arguments":["low",1]},"parameters":["arguments"]',
      ],
    ])("writes the arguments of a step's call with %s", (args, refused, file, text) => {
      const directory = writePackage({
        "lib.js": `export function set(value, count) {\n  globalThis.called = value;\n}\nexport const isFree = () => globalThis.called !== "${refused}";\n`,
        "test/set.js": `import { set } from "../lib.js";\nset("low", 1);\n`,
      });
      runCli(directory, [...args, "lib.js"]);
      expect(readFileSync(join(directory, file), "utf8")).toContain(text);
    });

    it.each(["relative", "absolute"])(
      "finds the literal calls of a package inside node_modules from its %s path",
      (kind) => {
        const directory = join(copyFixtures("passing"), "node_modules", "shouting");
        mkdirSync(join(directory, "test"), { recursive: true });
        writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
        writeFileSync(
          join(directory, "lib.js"),
          "export function shout(text, times) {\n  return text.toUpperCase().repeat(times);\n}\n",
        );
        writeFileSync(
          join(directory, "test/shout.js"),
          'import { shout } from "../lib.js";\nshout(5, 1);\n',
        );
        expect(runNode(directory, "test/shout.js").status).toBe(1);
        const result = runCli(directory, [
          kind === "relative" ? "lib.js" : join(directory, "lib.js"),
        ]);
        expect(result.status).toBe(10);
        expect(result.stdout).toContain("as an untyped parameter is: test/shout.js:2\n");
      },
    );

    it("reads no file beside a broken package.json that only mentions the export", () => {
      const directory = writePackage({
        "test/shout.js": 'import { shout as loud } from "../lib.js";\nloud("hi", 2);\n',
      });
      mkdirSync(join(directory, "test/broken"));
      writeFileSync(join(directory, "test/broken/package.json"), "{\n");
      writeFileSync(
        join(directory, "test/broken/list.js"),
        'import { shout } from "../../lib.js";\nexport const shouts = [shout];\n',
      );
      expect(runNode(directory, "test/shout.js").status).toBe(0);
      const result = runCli(directory, ["lib.js"]);
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain("as an untyped parameter is: test/shout.js:2\n");
    });

    it("parses a TypeScript file beside a broken package.json that only mentions the export", () => {
      const directory = writePackage({
        "test/shout.js": 'import { shout as loud } from "../lib.js";\nloud("hi", 2);\n',
      });
      mkdirSync(join(directory, "test/broken"));
      writeFileSync(join(directory, "test/broken/package.json"), "{\n");
      writeFileSync(
        join(directory, "test/broken/list.ts"),
        'import { shout } from "../../lib.js";\nexport const shouts = [shout];\n',
      );
      expect(getExit(runCli(directory, ["lib.js"]))).toEqual([0, ""]);
    });

    it("reads the JSDoc types of a JavaScript caller", () => {
      const directory = writePackage({
        "test/shout.js":
          '/** @type {{ lib: typeof import("../lib.js") }} */\nconst context = Object(await import("./context.js"));\ncontext.lib.shout("hi", 2);\n',
        "test/context.js": 'export * as lib from "../lib.js";\n',
      });
      expect(runNode(directory, "test/shout.js").status).toBe(0);
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("as an untyped parameter is: test/shout.js:3\n");
    });

    it("keeps the names of two callers without import statements apart", () => {
      const directory = writePackage({
        "test/local.ts":
          "// lib.js\nconst lib = { shout: (text: number) => text };\nlib.shout(5);\n",
        "test/shout.ts": 'const lib = await import("../lib.js");\nlib.shout("hi", 2);\n',
      });
      expect(runNode(directory, "test/shout.ts").status).toBe(0);
      const result = runCli(directory, ["lib.js"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("as an untyped parameter is: test/shout.ts:2\n");
    });

    it("keeps the stop where no call passes only literals", () => {
      const directory = writePackage({
        "test/shout.js": 'import { shout } from "../lib.js";\nshout(process.argv[2] ?? "hi", 2);\n',
      });
      expect(runNode(directory, "test/shout.js").status).toBe(0);
      const result = runCli(directory, ["lib.js"]);
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no shout: its parameter text is any, as an untyped parameter is, whose values tla-ts can't list\n",
      );
    });
  });

  describe("finds the literal calls of one untyped export among typed ones", () => {
    const getSites = (
      files: Record<string, string>,
      own = "",
      pick = "export const pick = (value: any) => typeof value;\n",
    ) => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "test"));
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "lib.ts"),
        `${pick}export const add = (left: number) => left + 1;\n${own}`,
      );
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      writeCallers(directory, 'import { add } from "../lib.ts";\nadd(1);\n');
      const result = runCli(directory, ["lib.ts"]);
      expect(getExit(result)).toEqual([0, ""]);
      return /its parameter value is any: (.*)\n/.exec(result.stdout)?.[1];
    };

    it.each([
      ["an export specifier", 'export { pick as choose } from "../lib.ts";\n'],
      ["an import specifier", 'import { pick as choose } from "../lib.ts";\nexport { choose };\n'],
      ["a constant", 'import { pick } from "../lib.ts";\nexport const choose = pick;\n'],
      ["an import alias", 'import * as lib from "../lib.ts";\nexport import choose = lib.pick;\n'],
    ])("follows %s that renames it", (_value, again) => {
      expect(
        getSites({
          "test/again.ts": again,
          "test/choose.ts":
            'import { add } from "../lib.ts";\nimport { choose } from "./again.ts";\nadd(1);\nchoose("a");\n',
        }),
      ).toBe("test/choose.ts:4");
    });

    it.each([
      [
        "a default export",
        "again.ts",
        'import { pick } from "../lib.ts";\nexport default pick;\n',
        'import choose from "./again.ts";',
      ],
      [
        "a member of a required module",
        "again.cjs",
        'const lib = require("../lib.ts");\nexports.choose = lib.pick;\n',
        'import { choose } from "./again.cjs";',
      ],
      [
        "a constant from a required module",
        "again.cjs",
        'const choose = require("../lib.ts").pick;\nexports.choose = choose;\n',
        'import { choose } from "./again.cjs";',
      ],
      [
        "a renamed binding of a required module",
        "again.cjs",
        'const { pick: choose } = require("../lib.ts");\nexports.choose = choose;\n',
        'import { choose } from "./again.cjs";',
      ],
      [
        "an assignment",
        "again.cjs",
        'const { pick } = require("../lib.ts");\nexports.choose = pick;\n',
        'import { choose } from "./again.cjs";',
      ],
    ])("follows %s in another module", (_value, name, again, imports) => {
      expect(
        getSites({
          [`test/${name}`]: again,
          "test/choose.ts": `import { add } from "../lib.ts";\n${imports}\nadd(1);\nchoose("a");\n`,
        }),
      ).toBe("test/choose.ts:4");
    });

    it("keeps the note in the order of the exports", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "lib.ts"),
        "export const first = (value: unknown[]) => value.length;\nexport const pick = (value: any) => typeof value;\nexport const last = (value: Promise<number>) => typeof value;\n",
      );
      writeFileSync(join(directory, "pick.ts"), 'import { pick } from "./lib.ts";\npick("a");\n');
      writeCallers(directory, 'import { first } from "../lib.ts";\nfirst([]);\n');
      const result = runCli(directory, ["lib.ts"]);
      expect(result.stdout.match(/^tla-ts calls (?:no )?\w+/gm)).toEqual([
        "tla-ts calls first",
        "tla-ts calls pick",
        "tla-ts calls no last",
      ]);
    });

    it("follows a property that renames it", () => {
      expect(
        getSites({
          "test/again.ts":
            'import { pick } from "../lib.ts";\nexport const tools = { choose: pick };\n',
          "test/choose.ts":
            'import { add } from "../lib.ts";\nimport * as choose from "./again.ts";\nadd(1);\nchoose.tools.choose("a");\n',
        }),
      ).toBe("test/choose.ts:4");
    });

    it.each([
      ["a default export", "export default pick;\n", 'import choose, { add } from "../lib.ts";'],
      [
        "a second name in its own module",
        "export { pick as choose };\n",
        'import { add, choose } from "../lib.ts";',
      ],
    ])("follows %s", (_value, own, imports) => {
      expect(getSites({ "test/choose.ts": `${imports}\nadd(1);\nchoose("a");\n` }, own)).toBe(
        "test/choose.ts:3",
      );
    });

    it("finds a call in a file that never names the module", () => {
      expect(
        getSites({
          "test/again.ts": 'export * from "../lib.ts";\n',
          "test/pick.ts": 'import { pick } from "./again.ts";\npick("a");\n',
          "test/start.ts": 'import { add } from "../lib.ts";\nimport "./pick.ts";\nadd(1);\n',
        }),
      ).toBe("test/pick.ts:2");
    });

    it("follows a function that its module exports as the default", () => {
      expect(
        getSites(
          { "test/choose.ts": 'import choose, { add } from "../lib.ts";\nadd(1);\nchoose("a");\n' },
          "",
          "export default function pick(value: any) {\n  return typeof value;\n}\n",
        ),
      ).toBe("test/choose.ts:3");
    });

    it("leaves out a call that no file naming the module loads", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "lib.ts"),
        "export const pick = (value: any) => typeof value;\nexport const add = (left: number) => left + 1;\n",
      );
      writeCallers(directory, 'import { add } from "../lib.ts";\nadd(1);\n');
      writeFileSync(join(directory, "again.ts"), 'export * from "./lib.ts";\n');
      writeFileSync(join(directory, "pick.ts"), 'import { pick } from "./again.ts";\npick("a");\n');
      expect(runCli(directory, ["lib.ts"]).stdout).toContain(
        "tla-ts calls no pick: its parameter value is any, whose values tla-ts can't list\n",
      );
    });

    it("lists the files in the order in which the whole package loads them", () => {
      const getCaller = (value: string) =>
        `import { pick } from "../lib.ts";\npick(${JSON.stringify(value)});\n`;
      expect(getSites({ "test/b.ts": getCaller("b"), "test/c.ts": getCaller("c") })).toBe(
        "test/b.ts:2, test/c.ts:2",
      );
      expect(
        getSites({
          "test/a.ts": 'import { add } from "../lib.ts";\nimport "./c.ts";\nadd(1);\n',
          "test/b.ts": getCaller("b"),
          "test/c.ts": getCaller("c"),
        }),
      ).toBe("test/c.ts:2, test/b.ts:2");
    });
  });

  describe("checks an export whose parameter is typed any only on its program's own literal calls", () => {
    const writePackage = (calls: string) => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "test"));
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "lib.ts"),
        "export const shout = (text: any) => text.toUpperCase();\n",
      );
      writeFileSync(
        join(directory, "test/shout.ts"),
        `import { shout } from "../lib.ts";\nconsole.log(${calls});\n`,
      );
      return directory;
    };

    it.each([
      ['"hi"', 0],
      ["5", 10],
    ])("agrees with Node where the program passes %s", (argument, status) => {
      const directory = writePackage(`shout(${argument})`);
      const node = runNode(directory, "test/shout.ts");
      expect(node.status).toBe(status === 0 ? 0 : 1);
      if (status !== 0)
        expect(node.stderr).toContain("TypeError: text.toUpperCase is not a function");
      const result = runCli(directory, ["lib.ts"]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        "tla-ts calls shout only on the program's own literal calls, as its parameter text is any: test/shout.ts:2\n",
      );
      if (status !== 0)
        expect(result.stdout).toContain(
          "shout throws: TypeError: text.toUpperCase is not a function",
        );
    });

    it("calls it with no value where no call passes only literals", () => {
      const directory = writePackage('shout(process.argv[2] ?? "hi")');
      expect(runNode(directory, "test/shout.ts").status).toBe(0);
      const result = runCli(directory, ["lib.ts"]);
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no shout: its parameter text is any, whose values tla-ts can't list\n",
      );
    });

    it("finds no call of a re-exported function at a local function's offsets", () => {
      const directory = writePackage('shout("hi")');
      writeFileSync(
        join(directory, "lib.ts"),
        'export const shout = (text: any) => text.toUpperCase();\nexport { quiet } from "./quiet.ts";\n',
      );
      writeFileSync(
        join(directory, "quiet.ts"),
        "export const quiet = (text: any) => text.toLowerCase();\n",
      );
      const result = runCli(directory, ["lib.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls no quiet: its parameter text is any, whose values tla-ts can't list\n",
      );
    });

    it("names an array of any as the kind of a rest parameter that it can't list", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "lib.ts"),
        "export const shoutAll = (...texts: Array<any>) => texts.map((text) => text.toUpperCase());\n",
      );
      const result = runCli(directory, ["lib.ts"]);
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no shoutAll: its parameter texts is an array of any, whose values tla-ts can't list\n",
      );
    });

    it("gives the reason it can't list an array instead of calling it an object with methods", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "lib.ts"),
        [
          "export const countRows = (rows: number[][]) => rows.length;",
          "export const countWaits = (waits: Promise<number>[]) => waits.length;",
          "",
        ].join("\n"),
      );
      const result = runCli(directory, ["lib.ts"]);
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        [
          "tla-ts calls no countRows: its parameter rows takes values it can't list: number[][] isn't finite: it has more than 1000000 values, which TLC lists at most",
          "tla-ts calls no countWaits: its parameter waits takes values it can't list: its type nests more than 24 types",
          "",
        ].join("\n"),
      );
    });
  });

  describe("checks on the heap model where the lowered state stops at a value", () => {
    const stepped =
      "let config = { max: 2 };\nexport const freeze = (): void => {\n  config = Object.freeze({ max: 2 });\n};\nexport const isSmall = (): boolean => config.max <= 2;\n";
    const getStarts = (stdout: string) => stdout.match(/^Starting\.\.\. \(/gm)?.length;

    it.each([
      [
        "a frozen object that a step assigns",
        stepped,
        "model.freeze(); console.log(JSON.stringify(model.isSmall()));",
        "true",
      ],
      [
        "a built-in function that a binding keeps",
        "const fns = { max: Math.max };\nexport const f = (x: 1 | 2): number => fns.max(x, 1);\n",
        "console.log(JSON.stringify([model.f(1), model.f(2)]));",
        "[1,2]",
      ],
    ])("passes as Node does for %s", (_value, source, calls, expected) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.ts"), source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); ${calls}`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      expect(node.stdout.trim()).toBe(expected);
      const result = runCli(directory, ["model.ts"]);
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain("No error has been found");
      expect(result.stdout).not.toContain("lowered state");
      expect(getStarts(result.stdout)).toBe(1);
    });

    it.each([[["-simulate", "num=3"]], [["-dfid", "3"]], [["-workers", "2"]]])(
      "passes with %j",
      (args) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "model.ts"), stepped);
        const result = runCli(directory, [...args, "model.ts"]);
        expect(getExit(result)).toEqual([0, ""]);
        expect(result.stdout).not.toContain("lowered state");
        expect(getStarts(result.stdout)).toBe(1);
      },
    );

    it("passes in a run of several files", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.ts"), stepped);
      writeFileSync(
        join(directory, "other.ts"),
        "export const isOne = (value: 1) => value === 1;\n",
      );
      const result = runCli(directory, ["model.ts", "other.ts"]);
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).not.toContain("lowered state");
      expect(getStarts(result.stdout)).toBe(2);
    });
  });

  describe("passes a tuple of fewer than two elements, or a record with numeric keys, to the model", () => {
    it.each([
      ["value: [1]", "[1]"],
      ['value: readonly ["only"]', '["only"]'],
      ["value: []", "[]"],
      ["value: { f: [1] }", "{ f: [1] }"],
      ["...value: [1]", "1"],
      ["...value: []", ""],
      ['value: Record<1 | 2, "x">', '{ 1: "x", 2: "x" }'],
      ['value: Record<"1" | "-2", "x">', '{ "-2": "x", 1: "x" }'],
    ])("agrees with Node for %s", (parameter, argumentsText) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const check = (${parameter}): number => {\n  throw new Error(JSON.stringify(value));\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)});\ntry { model.check(${argumentsText}); } catch (error) { console.log(error.message); }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`${JSON.stringify(`check throws: ${node}`)}\n`);
    });

    it("tells apart the lengths of a union of tuples", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const check = (value: [] | [1] | [2, 3]): number => {\n  if (value.length === 1) throw new Error(JSON.stringify(value));\n  return value.length;\n};\n`,
      );
      expect(getNodeThrows(directory, "[[], [1], [2, 3]]")).toBe('["[1]"]');
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"check throws: [1]"\n');
    });

    it.each([
      ['["a"] | { 1: "a" }', '["a"], { 1: "a" }'],
      ["[1, 1] | { 1: 1; 2: 1 }", "[1, 1], { 1: 1, 2: 1 }"],
      ["[] | { a?: 1 }", "[], {}, { a: 1 }, { a: undefined }"],
      ['Map<1, "a"> | ["a"]', 'new Map(), new Map([[1, "a"]]), ["a"]'],
      ['Map<"a", 1> | { a: 1 }', 'new Map(), new Map([["a", 1]]), { a: 1 }'],
      [
        'Map<"record", Map<"a", 1>> | Record<string, 1>',
        `new Map(), new Map([["record", new Map()]]), new Map([["record", new Map([["a", 1]])]]),
          ...[[], ["a"], ["b"], [""], ["a", "b"], ["", "a"], ["", "b"], ["", "a", "b"]]
            .map((keys) => Object.fromEntries(keys.map((key) => [key, 1])))`,
      ],
      [
        "Record<string, 1> | Map<string, 1>",
        `...[[], ["a"], ["b"], [""], ["a", "b"], ["", "a"], ["", "b"], ["", "a", "b"]].flatMap(
          (keys) => [Object.fromEntries(keys.map((key) => [key, 1])), new Map(keys.map((key) => [key, 1]))],
        )`,
      ],
      ['Set<["a"]> | Set<{ 1: "a" }>', 'new Set(), new Set([["a"]]), new Set([{ 1: "a" }])'],
      [
        "((key: 1) => 1) | { callback: Map<1, 1> }",
        "() => 1, { callback: new Map() }, { callback: new Map([[1, 1]]) }",
      ],
      ["bigint | { a: 1 }", "-3n, -2n, -1n, 0n, 1n, 2n, 3n, { a: 1 }"],
      ["bigint | { bigint: 1 }", "-3n, -2n, -1n, 0n, 1n, 2n, 3n, { bigint: 1 }"],
      [
        '{ x: ["a"] } | { x: { 1: "a" } } | { b: 1 } | null',
        '{ x: ["a"] }, { x: { 1: "a" } }, { b: 1 }, null',
      ],
      ['["a"] | { 1: "a" } | { array1: ["a"] }', '["a"], { 1: "a" }, { array1: ["a"] }'],
      [
        '{ x: ["a"] | { 1: "a" } } | { x: { array1: ["a"] } } | { x: { object2: { 1: "a" } } }',
        '{ x: ["a"] }, { x: { 1: "a" } }, { x: { array1: ["a"] } }, { x: { object2: { 1: "a" } } }',
      ],
      [
        "{ x: number | string } | { x: { number: 1 } }",
        '...[-3, -2, -1, 0, 1, 2, 3, "", "a", "b"].map((x) => ({ x })), { x: { number: 1 } }',
      ],
    ])("passes every value of %s", (union, values) => {
      const directory = copyFixtures("passing");
      const model = `const describe = (value) =>
  value instanceof Map || value instanceof Set
    ? \`\${value.constructor.name}\${describe([...value].sort())}\`
    : Array.isArray(value)
      ? \`[\${value.map(describe).join()}]\`
      : typeof value === "object" && value !== null
        ? \`{\${describe(Object.entries(value).sort())}}\`
        : typeof value === "function"
          ? "function"
          : String(value);
let last = "none";
export const read = (value) => { last = describe(value); };
`;
      writeFileSync(
        join(directory, "model.ts"),
        model
          .replace("describe = (value)", "describe = (value: unknown): string")
          .replace("read = (value)", `read = (value: ${union})`),
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `${model}console.log(JSON.stringify([...new Set([${values}].map((value) => (read(value), last)))]));`,
        ],
        { encoding: "utf8" },
      ).stdout.trim();
      appendFileSync(
        join(directory, "model.ts"),
        `export const isPassedInNode = (): boolean => last === "none" || ${node}.includes(last);\n`,
      );
      const result = runCli(directory, ["model.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(` ${JSON.parse(node).length + 1} distinct states found`);
    });

    it.each([
      '["a"] | { 1: "a" } | "a"',
      "bigint | [1]",
      '{ a: 1 } | { a: "a" }',
      "{ a: bigint } | { a: 1 }",
      '"a" | 1',
      'null | "a" | 1',
    ])("calls no function on %s, whose values TLC can't compare", (union) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const one = (): number => 1;\nexport const read = (value: ${union}): boolean => value === undefined;\n`,
      );
      const stdout = runCli(directory, ["model.ts"]).stdout;
      expect(stdout).toContain("tla-ts calls no read: its parameter value ");
      expect(stdout).toContain("TLC can't compare");
    });

    it("passes both values of a union inside another union whose members TLC compares", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const read = (value: { a: ["a"] | { 1: "a" } } | { a: ["b"] }): number => {\n  if (!Array.isArray(value.a)) throw new Error("read");\n  return 0;\n};\n`,
      );
      expect(
        getNodeThrows(directory, '[{ a: ["a"] }, { a: { 1: "a" } }, { a: ["b"] }]', "read"),
      ).toBe('["read"]');
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"read throws: read"');
    });

    it("calls no function on unions nested 12 levels deep whose members share types", () => {
      const levels = Array.from(
        { length: 12 },
        (_value, level) =>
          `type Left${level + 1} = { next: Left${level} } | { next: Right${level} };\ntype Right${level + 1} = { next: Left${level} } | { next: Right${level} };\n`,
      );
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `type Left0 = { left: 1 } | { right: 1 };\ntype Right0 = { left: 1 } | { right: 1 };\n${levels.join("")}export const one = (): number => 1;\nexport const read = (value: Left12): boolean => value === undefined;\n`,
      );
      const stdout = runCli(directory, ["model.ts"]).stdout;
      expect(stdout).toContain("tla-ts calls no read: its parameter value ");
      expect(stdout).toContain("its type nests more than 24 types");
    });

    it("passes each numeric key its own value", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.ts"),
        `export const check = (value: Record<1 | 2, "x" | "y">): number => {\n  if (value[1] === "x" && value[2] === "y") throw new Error(JSON.stringify(value));\n  return 0;\n};\n`,
      );
      expect(
        getNodeThrows(
          directory,
          `["x", "y"].flatMap((first) => ["x", "y"].map((second) => ({ 1: first, 2: second })))`,
        ),
      ).toBe('["{\\"1\\":\\"x\\",\\"2\\":\\"y\\"}"]');
      const result = runCli(directory, ["-strictThrows", "model.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(String.raw`"check throws: {\"1\":\"x\",\"2\":\"y\"}"`);
    });
  });

  describe("leaves out the values it can't pass, with a note", () => {
    const runModel = (model: string, values: string, name: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.ts"), model);
      return {
        thrown: getNodeThrows(directory, values, name),
        result: runCli(directory, ["-strictThrows", "model.ts"]),
      };
    };

    it("leaves out a constructor whose arguments TLC can't compare where it can call the function without it", () => {
      const checks = runModel(
        `interface Version {
  readonly major: number;
  isSame(other: Version): boolean;
}
interface Fields { major: number; minor: number; patch: number; prerelease?: (string | number)[] }
const create = (major: number): Version => ({ major, isSame: (other) => other.major === major });
export const make = (fields: Fields): Version => create(fields.major);
export const parse = (input: "1" | "2"): Version => create(Number(input));
export const next = (version: Version): number => {
  if (version.major === 2) throw new Error("next");
  return version.major + 1;
};
`,
        '["1", "2"].map((input) => model.parse(input))',
        "next",
      );
      expect(checks.thrown).toBe('["next"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"next throws: next"');
      expect(checks.result.stdout).toContain(
        "tla-ts calls next with Version := parse(input), without make(fields), whose arguments mix values that TLC can't compare\n",
      );
    });

    it("keeps a large constructor beside one whose arguments TLC can't compare", () => {
      const checks = runModel(
        `interface Hub<Value> {
  readonly total: number;
  readonly first: Value | undefined;
  has(value: Value): boolean;
}
interface Options<Value> { first: Value; a: number; b: number; c: number; d: number; e: number; f: number; g: number }
const create = <Value>(total: number, first: Value | undefined): Hub<Value> => ({ total, first, has: (value) => value === first });
export const make = <Value>(options: Options<Value>): Hub<Value> =>
  create(options.a + options.b + options.c + options.d + options.e + options.f + options.g, options.first);
export const tag = <Value>(names: (string | number)[] | undefined): Hub<Value> => create(names === undefined ? 0 : 1, undefined);
export const read = <Value>(hub: Hub<Value>): number => {
  if (hub.total === 7) throw new Error("read");
  return hub.total;
};
`,
        "[model.make({ first: 0, a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1 }), model.tag(undefined)]",
        "read",
      );
      expect(checks.thrown).toBe('["read"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"read throws: read"');
      expect(checks.result.stdout).toContain(
        "tla-ts calls read with Value := {0, 1, 2}; Hub<Value> := make(options), without tag(names), whose arguments mix values that TLC can't compare; numbers in Options<Value> as -1..1\n",
      );
    });

    it("calls a function on fewer values where its union inside another union makes too many argument lists", () => {
      const checks = runModel(
        `interface Entry { labels?: (string | number)[] }
export const compare = (left: Entry, right: Entry): number => {
  if (left.labels?.[0] === "a") throw new Error("compare");
  return 0;
};
`,
        '[{ labels: ["a"] }]',
        "compare",
      );
      expect(checks.thrown).toBe('["compare"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"compare throws: compare"');
    });

    it("calls no function whose union inside another union makes too many argument lists", () => {
      const checks = runModel(
        `interface Entry { major: number; labels?: (string | number)[] }
export const compare = (left: Entry, right: Entry, base: Entry): number => {
  if (left.major + right.major + base.major === 3) throw new Error("compare");
  return 0;
};
export const count = (left: number, entry?: Entry, other?: Entry, base?: Entry): number => {
  if (left === 1) throw new Error("count");
  return entry === undefined ? 0 : 1;
};
`,
        "[0, 1]",
        "count",
      );
      expect(checks.thrown).toBe('["count"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"count throws: count"');
      expect(checks.result.stdout).toContain(
        "tla-ts calls no compare: its parameter left takes values it can't list: (string | number)[] | undefined mixes values that TLC can't compare, such as a string and a number\n",
      );
      expect(checks.result.stdout).toContain(
        ["entry", "other", "base"]
          .map(
            (name) =>
              `tla-ts calls count without ${name}: its parameter ${name} takes values it can't list: (string | number)[] | undefined mixes values that TLC can't compare, such as a string and a number\n`,
          )
          .join(""),
      );
    });

    it("keeps every value of a required parameter where an optional one holds values that TLC can't compare", () => {
      const checks = runModel(
        `interface Options {
  count?: number;
  size?: number;
  limit?: number;
  seed?: string | number;
}
export const sample = <Value>(value: Value, options?: Options): number => {
  if (value === 2) throw new Error("sample");
  return options?.count ?? 0;
};
`,
        "[0, 1, 2]",
        "sample",
      );
      expect(checks.thrown).toBe('["sample"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"sample throws: sample"');
      expect(checks.result.stdout).toContain(
        "tla-ts calls sample without options: its parameter options takes values it can't list: Options | undefined mixes values that TLC can't compare, such as a string and a number\n",
      );
    });

    it("constructs a class without an optional parameter whose union inside another union has too many values", () => {
      const checks = runModel(
        `interface Options { width: number; height: number; labels?: (string | number)[] }
export class Panel {
  readonly size: 1 | 2;
  readonly options: Options | undefined;
  constructor(size: 1 | 2, options?: Options) {
    this.size = size;
    this.options = options;
  }
  measure() {
    if (this.size === 2) throw new Error("measure");
    return this.size;
  }
}
export const measure = (panel: Panel): number => panel.measure();
`,
        "[new model.Panel(1), new model.Panel(2)]",
        "measure",
      );
      expect(checks.thrown).toBe('["measure"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('throws: measure"');
      expect(checks.result.stdout).toContain(
        "tla-ts calls new Panel without options: (string | number)[] | undefined mixes values that TLC can't compare, such as a string and a number\n",
      );
    });

    it("constructs a class whose required parameter holds a union inside another union", () => {
      const checks = runModel(
        `export class Panel {
  readonly label: [string | number] | undefined;
  constructor(label: [string | number] | undefined) {
    this.label = label;
  }
}
export const measure = (panel: Panel): number => {
  if (panel.label?.[0] === "a") throw new Error("measure");
  return 1;
};
`,
        '[new model.Panel(["a"])]',
        "measure",
      );
      expect(checks.thrown).toBe('["measure"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('throws: measure"');
    });

    const boxes = `interface Box { readonly kind: string; open(): string }
const create = (kind: string): Box => ({ kind, open: () => kind });
export const fromText = (text: "a"): Box => create(text);
export const fromCount = (count: 1 | 2): Box => create(String(count));
`;

    it("names every constructor that it leaves out as TLC can't compare its arguments", () => {
      const checks = runModel(
        `${boxes}export const fromList = (list: (string | number)[] | undefined): Box => create("list");
export const fromPair = (first: 1, pair?: [] | { a?: 1 }): Box => create("pair");
export const read = (box: Box): number => {
  if (box.kind === "list") throw new Error("read");
  return 0;
};
`,
        "[model.fromList([])]",
        "read",
      );
      expect(checks.thrown).toBe('["read"]');
      expect(checks.result.status).toBe(0);
      expect(checks.result.stdout).toContain(
        "tla-ts calls read with Box := fromText(text), fromCount(count), fromPair(first), without fromList(list), fromPair(first, pair), whose arguments mix values that TLC can't compare\n",
      );
    });

    it("names no constructor as left out where it passes them all", () => {
      const checks = runModel(
        `${boxes}export const read = (box: Box): number => {
  if (box.kind === "2") throw new Error("read");
  return 0;
};
`,
        "[model.fromCount(2)]",
        "read",
      );
      expect(checks.thrown).toBe('["read"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain(
        "tla-ts calls read with Box := fromText(text), fromCount(count)\n",
      );
      expect(checks.result.stdout).not.toContain("without");
    });

    it("marks the values of a required parameter where an optional one takes values that it can't list", () => {
      const checks = runModel(
        `export const read = (value: [] | { a?: 1 }, ratio?: 0.5): number => {
  if (!Array.isArray(value)) throw new Error("read");
  return 0;
};
`,
        "[[], {}, { a: 1 }]",
        "read",
      );
      expect(checks.thrown).toBe('["read"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"read throws: read"');
      expect(checks.result.stdout).toContain(
        "tla-ts calls read without ratio: its parameter ratio takes values it can't list: 0.5 isn't an integer, and tla-ts lists only integers\n",
      );
    });

    it("marks a field's values for each function that takes it, beside a constructor that it leaves out", () => {
      const checks = runModel(
        `${boxes}export const fromList = (list: (string | number)[] | undefined): Box => create("list");
interface Fields { box: Box; value: [] | { a?: 1 } }
interface Options { fields: Fields }
export const first = (options: Options): number => (Array.isArray(options.fields.value) ? 0 : 1);
export const second = (options: Options): number => {
  if (!Array.isArray(options.fields.value)) throw new Error("second");
  return 0;
};
`,
        '[{ fields: { box: model.fromText("a"), value: {} } }]',
        "second",
      );
      expect(checks.thrown).toBe('["second"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"second throws: second"');
    });

    const partlyMade = `export interface Box<out A> { readonly value: A; read(): A }
export const make = (): Box<number> => ({ value: 99, read: () => 99 });
`;

    it.each([
      ["a listed box", '"value" in item && item.value === "a"', '{ value: "a", read: () => "a" }'],
      ["a made box", '"value" in item && item.value === 99', "model.make()"],
      ["the array", "Array.isArray(item)", '["a"]'],
      ["the object", '"1" in item && !Array.isArray(item)', '{ 1: "a" }'],
    ])("marks a type that a function makes only in part, and passes %s", (_value, test, value) => {
      const checks = runModel(
        `${partlyMade}export const pick = <A extends string | number>(item: Box<A> | ["a"] | { 1: "a" }): number => {
  if (${test}) throw new Error("pick");
  return 0;
};
`,
        `[${value}]`,
        "pick",
      );
      expect(checks.thrown).toBe('["pick"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"pick throws: pick"');
    });

    it.each([
      [
        "an unknown field and an array, beside a field that tells them apart",
        '{ kind: "x"; item: unknown } | { kind: "y"; item: number[] }',
        '{ kind: "y", item: [1] }',
        'value.kind === "y" && value.item.length === 1',
      ],
      [
        "an unknown field and an array that TLC compares first",
        "{ done: true; value: unknown } | { done?: false; value: number[] }",
        "{ value: [1] }",
        "value.done !== true && value.value.length === 1",
      ],
      [
        "two records whose values TLC can't compare",
        '{ item: Record<string, 1> } | { item: Record<string, "x"> }',
        '{ item: { "": "x" } }',
        'value.item[""] === "x"',
      ],
      [
        "a number and two records whose values TLC can't compare",
        '{ item: number | Record<string, 1> | Record<string, "x"> }',
        '{ item: { "": "x" } }',
        'typeof value.item !== "number" && value.item[""] === "x"',
      ],
      [
        "a tuple and an object whose first values TLC can't compare",
        '{ kind: "x"; item: ["x"] } | { kind: "y"; item: { 1: 1 } }',
        '{ kind: "y", item: { 1: 1 } }',
        'value.kind === "y"',
      ],
      [
        "two callbacks whose results TLC can't compare",
        '{ item: () => 1 } | { item: () => "x" }',
        '{ item: () => "x" }',
        'value.item() === "x"',
      ],
      [
        "a field with a Set and one with null",
        "{ item: Set<1> } | { item: null }",
        "{ item: null }",
        "value.item === null",
      ],
      [
        "arrays of a Set and of null",
        "Set<1>[] | null[]",
        "[null]",
        "value.length === 1 && value[0] === null",
      ],
      [
        "Maps of a Set and of null",
        "Map<1, Set<1>> | Map<1, null>",
        "new Map([[1, null]])",
        "value.get(1) === null",
      ],
      [
        "Sets of a Set and of null",
        "Set<Set<1>> | Set<null>",
        "new Set([null])",
        "[...value][0] === null",
      ],
    ])("calls a function on %s", (_value, type, thrown, test) => {
      const checks = runModel(
        `export const read = (value: ${type}): number => {
  if (${test}) throw new Error("read");
  return 0;
};
`,
        `[${thrown}]`,
        "read",
      );
      expect(checks.thrown).toBe('["read"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"read throws: read"');
    });

    it("calls a function on an object whose field TLC can't compare with the tag of a listed box", () => {
      const checks = runModel(
        `${partlyMade}export const pick = <A extends string | number>(item: Box<A> | { listed: 1 }): number => {
  if ("listed" in item) throw new Error("pick");
  return 0;
};
`,
        "[{ listed: 1 }]",
        "pick",
      );
      expect(checks.thrown).toBe('["pick"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"pick throws: pick"');
    });

    it("calls a function on an object whose field TLC can't compare with the tag of a made box", () => {
      const checks = runModel(
        `export interface Box { readonly kind: string; open(): string }
export const make = (): Box => ({ kind: "box", open: () => "box" });
export const pick = (item: Box | { constructed: 1 }): number => {
  if ("constructed" in item) throw new Error("pick");
  return 0;
};
`,
        "[{ constructed: 1 }]",
        "pick",
      );
      expect(checks.thrown).toBe('["pick"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"pick throws: pick"');
    });

    it("numbers no name for a function that it doesn't call", () => {
      const checks = runModel(
        `interface Box { readonly kind: string; open(): string }
interface Entry { major: number; labels?: (string | number)[] }
const create = (kind: string): Box => ({ kind, open: () => kind });
export const fromText = (text: "a" | "b"): Box => create(text);
export const compare = (box: Box, left: Entry, right: Entry, base: Entry): number =>
  left.major + right.major + base.major;
export const keep = <Kept extends Box>(kept: Kept): string => {
  if (kept.kind === "b") throw new Error("keep");
  return kept.open();
};
`,
        '["a", "b"].map((text) => model.fromText(text))',
        "keep",
      );
      expect(checks.thrown).toBe('["keep"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain(
        'Kept := ({[constructed |-> [fromText |-> <<argument_1>>]] : argument_1 \\in (({"a", "b"}))})\n',
      );
    });

    it("keeps the call of a function at the limit of argument lists when it marks a union inside two constructors", () => {
      const checks = runModel(
        `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
interface Crate { readonly held: string; open(): string }
interface Box { readonly crate: Crate; unpack(): Crate }
export const pack = (value: ["a"] | { 1: "a" }): Crate => {
  const held = Array.isArray(value) ? "array" : "object";
  return { held, open: () => held };
};
export const wrap = (crate: Crate): Box => ({ crate, unpack: () => crate });
export const read = (box: Box, first: Digit, second: Digit, third: Digit, fourth: 0 | 1 | 2 | 3 | 4): number => {
  if (box.crate.held === "object") throw new Error("read");
  return first + second + third + fourth;
};
`,
        '[model.wrap(model.pack({ 1: "a" }))]',
        "read",
      );
      expect(checks.thrown).toBe('["read"]');
      expect(checks.result.status).toBe(10);
      expect(checks.result.stdout).toContain('"read throws: read"');
      expect(checks.result.stdout).toContain(
        "tla-ts calls read with Crate := pack(value); Box := wrap(crate)\n",
      );
    });
  });

  describe("makes a step fair for each value that the set its guard reads can hold", () => {
    const getSource = (type: string, values: string, body: string, extra: string) =>
      `import { TLA } from "tla";\nconst initial = ["root", "guest"];\nlet users = new Set<${type}>(${values});\nexport const remove = (u: ${type}) => {\n  if (!users.has(u)) return;\n  ${body}\n};\nTLA.fair(remove);\n${extra}`;
    const emptied = "export const emptied = TLA.eventually(() => users.size === 0);\n";
    const note =
      "tla-ts makes remove fair for some value of u, not for each one: it can't list every value that users holds\n";
    const checkSource = (source: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "fair.ts"), source);
      return runCli(directory, ["fair.ts"]);
    };

    it.each([
      ["the strings that the set starts with", "string", '["root", "guest"]'],
      ["the numbers, outside the ones it samples, that the set starts with", "number", "[10, 20]"],
    ])("passes where the step deletes each of %s", (_label, type, values) => {
      const result = checkSource(getSource(type, values, "users.delete(u);", emptied));
      expect(result.stdout).toContain("Model checking completed. No error has been found.\n");
      expect(result.stdout).not.toContain(note);
      expect(getExit(result)).toEqual([0, ""]);
    });

    it("finds the violation where the step never deletes", () => {
      const result = checkSource(
        getSource(
          "string",
          '["root", "guest"]',
          "calls = calls === 0 ? 1 : 0;",
          `let calls = 0;\n${emptied}`,
        ),
      );
      expect(result.stdout).toContain("Error: Temporal property emptied was violated.\n");
      expect(result.stdout).not.toContain(note);
      expect(getExit(result)[0]).toBe(13);
    });

    it("makes the step fair as one action where it can't list the values, and says so", () => {
      const result = checkSource(getSource("string", "initial", "users.delete(u);", emptied));
      expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.\n");
      expect(getExit(result)).toEqual([0, ""]);
    });

    it("says nothing of the fairness where no property needs it", () => {
      const result = checkSource(
        getSource(
          "string",
          "initial",
          "users.delete(u);",
          "export const isSmall = () => users.size <= 2;\n",
        ),
      );
      expect(result.stdout).not.toContain(note);
      expect(getExit(result)).toEqual([0, ""]);
    });

    it.each([
      ["a non-literal add", 'export const restore = (name: "root") => {\n  users.add(name);\n};\n'],
      ["a reassignment", "export const reset = () => {\n  users = new Set<string>();\n};\n"],
      ["an alias", "const listed = users;\nexport const isListed = () => listed.size <= 2;\n"],
      [
        "a call that takes the set",
        "const getSize = (set: Set<string>) => set.size;\nexport const isSmall = () => getSize(users) <= 2;\n",
      ],
      ["a spread", "export const isSmall = () => [...users].length <= 2;\n"],
      ["a clear", "export const reset = () => {\n  users.clear();\n};\n"],
      [
        "an add in a callback",
        'export const later = () => {\n  [0].forEach(() => users.add("root"));\n};\n',
      ],
    ])("can't list the values where the program has %s", (_form, extra) => {
      const result = checkSource(
        getSource("string", '["root", "guest"]', "users.delete(u);", emptied + extra),
      );
      expect(result.stdout).toContain(note);
    });
  });

  it("calls no export whose parameter holds an integer past TLC's, and checks the others", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `export const mask = (m: 0xffffffff): number => m >>> 0;\nexport const huge = (x: 1e21): number => x;\nexport const padded = (r: { "007": "x" }): string => r["007"];\nexport const check = (x: 2147483647 | -2147483647): number => {\n  if (x < 0) throw new Error(String(x));\n  return x;\n};\n`,
    );
    const result = runCli(directory, ["-strictThrows", "model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      "tla-ts calls no mask: its parameter m takes values it can't list: 4294967295 is outside the 32-bit integers that TLC lists\n",
    );
    expect(result.stdout).toContain(
      "tla-ts calls no huge: its parameter x takes values it can't list: 1e+21 is outside the 32-bit integers that TLC lists\n",
    );
    expect(result.stdout).toContain(
      `tla-ts calls no padded: its parameter r takes values it can't list: { "007": "x"; } isn't finite: TLA+ can't name the field 007\n`,
    );
    expect(result.stdout).toContain('"check throws: -2147483647"\n');
  });

  it("calls an export with each bigint literal its parameter takes, and names why it calls none with a fraction", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `export const add = (x: 1n | 2n): bigint => {\n  if (x === 2n) throw new Error(String(x));\n  return x;\n};\nexport const pick = (v: -1 | 0.5 | 1000): number => v;\nexport const wide = (x: 0x80000000n): bigint => x;\n`,
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { add } from "./model.ts";\nfor (const x of [1n, 2n]) {\n  try {\n    console.log(String(add(x)));\n  } catch (error) {\n    console.log(error.message);\n  }\n}\n',
    );
    expect(runNode(directory, "run.ts").stdout).toBe("1\n2\n");
    const result = runCli(directory, ["-strictThrows", "model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      '"add throws: 2"\n[function |-> "add", arguments |-> <<[bigint |-> 2]>>, at |-> "model.ts:1"]\n',
    );
    expect(result.stdout).toContain(
      "tla-ts calls no pick: its parameter v takes values it can't list: 0.5 isn't an integer, and tla-ts lists only integers\n",
    );
    expect(result.stdout).toContain(
      "tla-ts calls no wide: its parameter x takes values it can't list: 2147483648n is outside the 32-bit integers that TLC lists\n",
    );
  });

  it("names a step whose parameter a guard on the state picks after its function, without its arguments", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "guarded.ts"),
      'let users = new Set<string>(["root", "guest"]);\nexport const remove = (u: string) => {\n  if (!users.has(u)) return;\n  users.delete(u);\n};\nexport const addGuest = () => {\n  users.add("guest");\n};\nexport const rootStays = () => users.has("root");\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { remove, rootStays } from "./guarded.ts";\nremove("root");\nconsole.log(rootStays());\n',
    );
    expect(runNode(directory, "run.ts").stdout).toBe("false\n");
    const result = runCli(directory, ["guarded.ts"]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain("Error: Invariant rootStays is violated.");
    expect(result.stdout).toMatch(
      /^State 2: <remove line \d+, col \d+ to line \d+, col \d+ of module ProgramCode>$/m,
    );
  });

  it("keeps the fairness of each argument of a step whose parameter a guard on the state picks", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "restore.ts"),
      'import { TLA } from "tla";\n' +
        "let users = new Set<number>([1, 2]);\nexport const remove = (u: number) => {\n  if (!users.has(u)) return;\n  users.delete(u);\n};\nTLA.fair(remove);\nexport const restore = () => {\n  if (users.has(1)) return;\n  users.add(1);\n};\nexport const twoGone = TLA.eventually(() => !users.has(2));\n",
    );
    const result = runCli(directory, ["restore.ts"]);
    expect(result.stdout).toContain("Model checking completed. No error has been found.\n");
    expect(result.stdout).toContain(
      "9 states generated, 5 distinct states found, 0 states left on queue.\n",
    );
    expect(result.status).toBe(0);
  });

  describe("starts a worker for a directory that it checks", () => {
    const PRINT_THREAD =
      'import { isMainThread } from "node:worker_threads";\nconsole.error(isMainThread ? "main" : "worker");\n';
    const runThreads = (args: string[]) => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "service"));
      writeFileSync(join(directory, "service/store.ts"), "export const read = async () => 1;\n");
      mkdirSync(join(directory, "Spec"));
      writeFileSync(
        join(directory, "Spec.tla"),
        "---- MODULE Spec ----\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\n====\n",
      );
      writeFileSync(join(directory, "Spec.cfg"), "INIT Init\nNEXT Next\n");
      return spawnSync(
        process.execPath,
        ["--import", `data:text/javascript,${encodeURIComponent(PRINT_THREAD)}`, DIST_CLI, ...args],
        { cwd: directory, encoding: "utf8" },
      );
    };

    it.each([[["service"]], [["-workers", "1", "service/"]], [["tlc2.TLC", "service"]]])(
      "with %j",
      (args) => {
        const result = runThreads(args);
        expect(result.stderr.match(/^(?:main|worker)$/gm)).toEqual(["main", "worker"]);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
      },
    );

    it.each([[["Spec"]], [["-metadir", "service", "-fpmem", "2", "Spec"]]])(
      "but not for a spec beside a directory of its name, with %j",
      (args) => {
        const result = runThreads(args);
        expect(getExit(result)).toEqual([0, "main\n"]);
        expect(result.stdout).toContain("1 distinct states found");
        expect(result.stdout.match(/^Using -fpmem/gm)?.length ?? 0).toBe(args.length > 1 ? 1 : 0);
      },
    );
  });

  describe("checks a directory as one service", () => {
    const getTraceOutput = (stdout: string) =>
      stdout.replaceAll(/ line \d+, col \d+ to line \d+, col \d+ of module ProgramCode/g, "");
    const trace = `State 1: <Initial predicate>
/\\ running = <<>>
/\\ returned = <<>>
/\\ openRequests = <<>>
/\\ store.rows = [a |-> "running"]
/\\ store.isCompleted = FALSE

State 2: <runs_cancel("a")>
/\\ running = <<"runs.cancel(\\"a\\")">>
/\\ returned = <<>>
/\\ openRequests = <<"select a">>
/\\ store.rows = [a |-> "running"]
/\\ store.isCompleted = FALSE

State 3: <runs_complete("a")>
/\\ running = <<"runs.cancel(\\"a\\")", "runs.complete(\\"a\\")">>
/\\ returned = <<>>
/\\ openRequests = <<"select a", "update a completed">>
/\\ store.rows = [a |-> "running"]
/\\ store.isCompleted = FALSE

State 4: <CompleteRequest>
/\\ running = <<"runs.cancel(\\"a\\")", "runs.complete(\\"a\\")">>
/\\ returned = <<>>
/\\ openRequests = <<"update a completed", "update a cancelling">>
/\\ store.rows = [a |-> "running"]
/\\ store.isCompleted = FALSE

State 5: <CompleteRequest>
/\\ running = <<"runs.cancel(\\"a\\")">>
/\\ returned = <<"runs.complete(\\"a\\") returns undefined">>
/\\ openRequests = <<"update a cancelling">>
/\\ store.rows = [a |-> "completed"]
/\\ store.isCompleted = TRUE

State 6: <CompleteRequest>
/\\ running = <<>>
/\\ returned = <<"runs.cancel(\\"a\\") returns undefined">>
/\\ openRequests = <<>>
/\\ store.rows = [a |-> "cancelling"]
/\\ store.isCompleted = TRUE
`;

    it("reports the trace where cancel reads running, complete writes completed, then cancel writes cancelling, as no order of the calls gives its results", () => {
      const result = runCli(copyFixtures("service"), ["src"]);
      expect(result.status).toBe(12);
      expect(getTraceOutput(result.stdout)).toContain(`Error: Invariant Linearizable is violated.
Error: The behavior up to this point is:
${trace}
No order of the calls after state 1, run one at a time, gives these results and ends in state 6:
runs.complete("a") returns undefined
runs.cancel("a") returns undefined
3654 states generated, 735 distinct states found, 0 states left on queue.`);
    });

    it.each([
      [
        "changes",
        "calls += 1;",
        "tla-ts doesn't show the variables of these modules in a trace: ../count.cjs\n",
      ],
      [
        "changes another name of",
        "const same = store;\n  same.count += 1;",
        "tla-ts doesn't show the variables of these modules in a trace: ../count.cjs\n",
      ],
      [
        "changes an argument that is",
        "change(store);",
        "tla-ts doesn't show the variables of these modules in a trace: ../count.cjs\n",
      ],
      ["reads", "void calls;", ""],
      [
        "changes a variable of its own with the name of",
        "const calls = { count: 0 };\n  calls.count += 1;",
        "",
      ],
    ])(
      "names a CommonJS module that a trace leaves out only where its function changes its variable: it %s it",
      (_value, body, note) => {
        const directory = copyFixtures("service");
        writeFileSync(
          join(directory, "count.cjs"),
          `let calls = 0;\nconst store = { count: 0 };\nconst change = (held) => {\n  held.count += 1;\n};\nexports.count = () => {\n  ${body}\n};\n`,
        );
        mkdirSync(join(directory, "counted"));
        writeFileSync(
          join(directory, "counted", "api.ts"),
          'import { request } from "tla-ts:io";\nimport { count } from "../count.cjs";\nlet isCalled = false;\nexport const call = async () => {\n  if (isCalled) return;\n  isCalled = true;\n  await request("count", () => count());\n};\n',
        );
        const result = runCli(directory, ["counted"]);
        expect(result.status).toBe(0);
        expect(result.stdout.split("TLC2 Version")[0]).toBe(note);
      },
    );

    it("reports a service's own invariant before the calls' order", () => {
      const directory = copyFixtures("service");
      const runs = join(directory, "src", "runs.ts");
      writeFileSync(
        runs,
        `${readFileSync(runs, "utf8").replace("import { select, update }", "import { isCompletedKept, select, update }")}
export const staysCompleted = () => isCompletedKept();
`,
      );
      const result = runCli(directory, ["src"]);
      expect(result.status).toBe(12);
      expect(getTraceOutput(result.stdout))
        .toContain(`Error: Invariant runs.staysCompleted is violated.
Error: The behavior up to this point is:
${trace}
184 states generated, 118 distinct states found, 72 states left on queue.`);
    });

    it("finds the lost update where each call awaits a tick, with the states of a call that awaits a promise job", () => {
      const check = (queue: string, counted: string) => {
        const directory = copyFixtures("service");
        mkdirSync(join(directory, "counter"));
        writeFileSync(
          join(directory, "counter", "api.ts"),
          `import { request } from "tla-ts:io";
let stored = 0;
export const add = async () => {
  const read = await request("read", () => stored);
  await new Promise<void>((resolve) => { ${queue}(resolve); });
  await request("write", () => { stored = (${counted} + 1) % 3; });
};
`,
        );
        const result = runCli(directory, ["counter"]);
        return [
          result.status,
          getTraceOutput(result.stdout.slice(result.stdout.indexOf("Error:"))).replace(
            /\nFinished .*/,
            "",
          ),
        ];
      };
      const lost = check("process.nextTick", "read");
      expect(lost).toEqual(check("queueMicrotask", "read"));
      expect(lost).toEqual([12, expect.stringContaining("Invariant Linearizable is violated")]);
      expect(check("process.nextTick", "stored")[0]).toBe(0);
    });

    describe("limits how many calls of each function run at once", () => {
      const writePool = () => {
        const directory = copyFixtures("service");
        mkdirSync(join(directory, "pool"));
        writeFileSync(
          join(directory, "pool", "api.ts"),
          `import { request } from "tla-ts:io";
let inside = 0;
export const job = async () => {
  inside += 1;
  await request("work", () => {});
  inside -= 1;
};
export const atMostTwo = () => inside <= 2;
`,
        );
        return directory;
      };

      it("passes at the default, and says that it is 2", () => {
        const result = runCli(writePool(), ["pool"]);
        expect(result.stderr).toBe("tla-ts starts at most 2 calls of each function at once\n");
        expect(result.stdout).toContain("Model checking completed. No error has been found.\n");
        expect(result.status).toBe(0);
      });

      it("finds the violation that three calls make with -calls 3, as Node does", () => {
        const directory = writePool();
        const result = runCli(directory, ["-calls", "3", "pool"]);
        expect(result.stderr).toBe("tla-ts starts at most 3 calls of each function at once\n");
        expect(result.stdout).toContain("Error: Invariant api.atMostTwo is violated.");
        expect(result.status).toBe(12);
        const hook = `import { registerHooks } from "node:module";
registerHooks({ resolve: (specifier, context, next) => specifier === "tla-ts:io" ? { url: "data:text/javascript,export const request = async (label, run) => run();", shortCircuit: true } : next(specifier, context) });`;
        const node = spawnSync(
          process.execPath,
          [
            "--import",
            `data:text/javascript,${encodeURIComponent(hook)}`,
            "--input-type=module",
            "--eval",
            `const { atMostTwo, job } = await import(${JSON.stringify(pathToFileURL(join(directory, "pool", "api.ts")).href)});
const holds = [1, 2, 3].map(() => (job(), atMostTwo()));
console.log(JSON.stringify(holds));`,
          ],
          { encoding: "utf8" },
        );
        expect(node.stdout).toBe("[true,true,false]\n");
      });

      it.each(["0", "-1", "1.5", "two"])("rejects -calls %s", (calls) => {
        const result = runCli(writePool(), ["-calls", calls, "pool"]);
        expect(result.stdout + result.stderr).toContain(
          `Error: expect a positive integer for -calls option. But encountered ${calls}`,
        );
        expect(result.status).toBe(1);
      });
    });

    it.each([["-simulate"], ["-dfid", "3"]])(
      "stops where %j would check part of the state graph",
      (...flags) => {
        expect(getExit(runCli(copyFixtures("service"), [...flags, "src"]))).toEqual([
          255,
          "TlaTypeScriptError: tla-ts can't check a service's calls in simulation or depth-first search: it compares them with the whole state graph\n",
        ]);
      },
    );

    it.each([
      [["a/b.ts", "a_b.ts"], "tla-ts can't name both a/b.ts and a_b.ts a_b in a service's entry"],
      [
        ["run-list.ts"],
        "tla-ts can't name the module run-list.ts in a service's entry: run-list isn't an identifier",
      ],
      [
        ["tla-ts-service.ts"],
        "tla-ts can't check src as a service: it holds a file named tla-ts-service.ts, the name of the entry that tla-ts makes",
      ],
    ])("stops where the files %j can't make its entry", (files, message) => {
      const directory = copyFixtures("service");
      for (const file of files) {
        mkdirSync(join(directory, "src", file, ".."), { recursive: true });
        writeFileSync(join(directory, "src", file), "export const step = async () => {};\n");
      }
      expect(getExit(runCli(directory, ["src"]))).toEqual([
        255,
        `TlaTypeScriptError: ${message}\n`,
      ]);
    });

    it.each([
      ["export const limit = 3;\n", "it exports no function"],
      [
        'export const set = async (value: 1 | "1") => value;\n',
        "it can call none of the functions\ntla-ts calls no main.set: its parameter value is a union of string and number, whose values TLC can't compare",
      ],
    ])("stops at a directory that holds %j", (source, reason) => {
      const directory = copyFixtures("service");
      mkdirSync(join(directory, "bare"));
      writeFileSync(join(directory, "bare/main.ts"), source);
      expect(getExit(runCli(directory, ["bare"]))).toEqual([
        255,
        `TlaTypeScriptError: tla-ts can't check bare: ${reason}\n`,
      ]);
    });
  });
});
