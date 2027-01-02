import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { version } from "../../package.json";
import { DIST_CLI } from "./cli-harness";
import { copyFixtures, FIXTURES, getExit, runCli, runNode } from "./typescript-cli-harness";

describe("the CLI with TypeScript files", () => {
  const getLongInputs = (offset: number) => ({
    "string.ts": `const text = JSON.parse(JSON.stringify("a".repeat(20000)));\nif (text.length !== ${20000 + offset}) throw new Error("length");\n`,
    "array.ts": `const items = JSON.parse("[" + "0,".repeat(7999) + "0]");\nif (items.length !== ${8000 + offset}) throw new Error("length");\n`,
  });

  it.each(["string.ts", "array.ts"] as const)(
    "checks %s, which loops over a long input, as Node runs it",
    (file) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), getLongInputs(0)[file]);
      expect(runNode(directory, file).status).toBe(0);
      const result = runCli(directory, [file]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    },
  );

  it.each([
    ["-invlevel", "3", 12, /Error: Invariant __DebuggerExpr__\d+ is violated\./, 3],
    ["-inv", 'TLCGet("level") < 5', 0, "No error has been found.", 4],
    ["-inv", "Init", 12, "Error: Invariant Init is violated.", 2],
    ["-inv", "isSmall", 0, "No error has been found.", 4],
  ])("checks %s %s on a TypeScript file", (flag, value, status, message, states) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "count.ts"),
      `let count = 0;
export const add = () => {
  if (count < 3) count++;
};
export const isSmall = () => count < 9;
`,
    );
    const result = runCli(directory, [flag, value, "count.ts"]);
    expect(result.stdout).toMatch(message);
    expect(result.stdout).toContain(`${states} distinct states found`);
    expect(result.status).toBe(status);
  });

  it("reports an -inv that doesn't parse on a TypeScript file as TLC does", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "count.ts"), "export const add = () => 1;\n");
    const result = runCli(directory, ["-inv", "x <", "count.ts"]);
    expect(result.stdout).toContain('Syntax error while parsing breakpoint expression "x <"');
    expect(result.status).toBe(150);
  });

  it.each([
    [
      "an instance that a fault stops",
      14,
      "TypeError: Cannot read properties of undefined (reading 'length')",
      `  read(): number {
    return this.names[this.count === 3 ? 1 : 0].length;
  }
`,
    ],
    [
      "an instance that grows without end",
      75,
      "tla-ts stopped the check of Counter at 1,001 states: Counter.increment",
      "",
    ],
  ])("writes no trace spec for %s", (_label, status, message, method) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "counter.ts"),
      `export class Counter {
  private count = 0;
  private names = ["a"];
  increment(): void {
    this.count += 1;
  }
${method}}
`,
    );
    const files = readdirSync(directory);
    const result = runCli(directory, ["counter.ts"]);
    expect(result.stdout).toContain(message);
    expect(result.status).toBe(status);
    expect(readdirSync(directory)).toEqual(files);
  });

  it("lists globalThis's names in the order of Node's main thread, not of the CLI's worker", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "order.mts"),
      'const names = Object.getOwnPropertyNames(globalThis);\nif (names.indexOf("WebAssembly") < names.indexOf("process")) throw new Error("order");\n',
    );
    expect(runNode(directory, "order.mts").status).toBe(0);
    const result = runCli(directory, ["order.mts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  it.each(["string.ts", "array.ts"] as const)(
    "exits with Node's code and stderr where %s, which loops over a long input, throws",
    (file) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), getLongInputs(1)[file]);
      const result = runCli(directory, [file]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
      expect(result.status).toBe(1);
    },
    120_000,
  );

  it("exits with the code of a script's process.exit, which runs no finally, as Node does", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "exit.ts"),
      'try {\n  process.exit(3);\n} finally {\n  throw new Error("finally");\n}\n',
    );
    const result = runCli(directory, ["exit.ts"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "exit.ts")));
    expect(result.status).toBe(3);
  });

  it.each([
    [
      "throws, which leaves the later ticks, jobs and timers unrun",
      1,
      'process.nextTick(() => {\n  throw new Error("first");\n});\nprocess.nextTick(() => {\n  throw new Error("second");\n});\nqueueMicrotask(() => {\n  throw new Error("job");\n});\nsetTimeout(() => {\n  throw new Error("timer");\n}, 0);\n',
    ],
    [
      "calls process.exit",
      3,
      'process.nextTick(() => {\n  process.exit(3);\n});\nprocess.nextTick(() => {\n  throw new Error("second");\n});\n',
    ],
  ])("exits with Node's code and stderr where a tick %s", (_value, status, source) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "tick.cjs"), source);
    const result = runCli(directory, ["tick.cjs"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "tick.cjs")));
    expect(result.status).toBe(status);
  });

  it("runs ticks in Node's order from a module unit that another module type wrote", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "tick.js"),
      'const log = [];\nprocess.nextTick(() => log.push("t"));\nPromise.resolve().then(() => log.push("m"));\nsetTimeout(() => {\n  if (log.join() !== "t,m") process.exit(4);\n}, 0);\nexport {};\n',
    );
    const runs = ["{}", '{ "type": "module" }', "{}"].map((manifest) => {
      writeFileSync(join(directory, "package.json"), manifest);
      return [
        runNode(directory, "tick.js").status,
        spawnSync(process.execPath, [DIST_CLI, "tick.js"], {
          cwd: directory,
          encoding: "utf8",
          env: {
            ...process.env,
            TLA_TS_MODULE_UNITS: "1",
            TLA_TS_UNIT_DIR: join(directory, "units"),
          },
        }).status,
      ];
    });
    expect(existsSync(join(directory, "units"))).toBe(true);
    expect(runs).toEqual([
      [4, 4],
      [0, 0],
      [4, 4],
    ]);
  });

  it("passes a script that calls process.exit(0) in a job before a timer throws, as Node does", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "exit.ts"),
      'void (async () => {\n  await null;\n  process.exit(0);\n})();\nsetTimeout(() => {\n  throw new Error("late");\n}, 0);\n',
    );
    expect(runNode(directory, "exit.ts").status).toBe(0);
    const result = runCli(directory, ["exit.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  it("checks a TypeScript file without writing the TLA+ spec and config it compiles to", () => {
    const directory = copyFixtures("passing");
    const files = readdirSync(directory);
    const result = runCli(directory, ["counter.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Parsing file ${join(realpathSync(directory), "counter.ts")}`);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.stdout).toContain("4 distinct states found");
    expect(readdirSync(directory)).toEqual(files);
  });

  it("checks a file of JSX", () => {
    const directory = copyFixtures("passing");
    cpSync(join(FIXTURES, "../jsx/likes.tsx"), join(directory, "likes.tsx"));
    const result = runCli(directory, ["likes.tsx"]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain(`Parsing file ${join(realpathSync(directory), "likes.tsx")}`);
    expect(result.stdout).toContain("Invariant showsNoNegativeCount is violated.");
  });

  it("prints a line for each exported function that it calls nowhere, and checks the rest", () => {
    const result = runCli(copyFixtures("passing"), ["library.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "tla-ts calls no apply: its parameters make 823,543 argument lists with callbacks as tables of their first argument, more than the 10,000 it calls with values in place of a type",
    );
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  describe("reads the types an export's parameters import from another file", () => {
    const SHAPES = `export type Size = "small" | "large";\nexport interface Box {\n  readonly size: Size;\n}\nexport const area = (size: Size) => (size === "small" ? 1 : 4);\n`;
    const getModel = (limit: number) =>
      `import type { Box } from "./shapes.ts";\nimport { area } from "./shapes.ts";\nexport type { Size } from "./shapes.ts";\nexport const measure = (size: import("./shapes.ts").Size, box: Box["size"]) => {\n  if (area(size) + area(box) === ${limit}) throw new Error("measure " + size + box);\n  return area(size) + area(box);\n};\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "shapes.ts"), SHAPES);
      writeFileSync(join(directory, "measure.ts"), getModel(9));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { measure } from "./measure.ts"; measure("large", "large");',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      const result = runCli(directory, ["measure.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "shapes.ts"), SHAPES);
      writeFileSync(join(directory, "measure.ts"), getModel(8));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { measure } from "./measure.ts"; measure("large", "large");',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: measure largelarge");
      const result = runCli(directory, ["-strictThrows", "measure.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('"measure largelarge"');
    });
  });

  describe("names an error that Node makes, and exits as for one that the program makes", () => {
    const COUNT =
      "let count = 0;\nexport const step = () => {\n  count = (count + 1) % 4;\n  STEP\n};\n";
    const LAW =
      'import { TLA } from "tla";\nexport const law = TLA.forall((value: 0 | 1) => {\n  FAIL\n  return value < 2;\n});\n';
    const FAIL = 'if (count === 3) decodeURIComponent("%");';

    it.each([
      [
        "an invariant",
        `${COUNT.replace("  STEP\n", "")}export const isSmall = () => {\n  ${FAIL}\n  return true;\n};\n`,
        76,
      ],
      ["a step", COUNT.replace("STEP", FAIL), 14],
      ["a law", LAW.replace("FAIL", FAIL.replace("count === 3", "value === 1")), 75],
      ["the top level", `const count = 3;\n${FAIL}\nexport const getCount = () => count;\n`, 10],
    ])("thrown in %s", (_place, source, status) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "decode.ts"), source);
      const decoded = runCli(directory, ["-strictThrows", "decode.ts"]);
      expect(decoded.stdout).toMatch(/URIError, with the message that Node writes/);
      expect(decoded.stdout).not.toContain("tla-ts can't");
      expect(decoded.status).toBe(status);
      writeFileSync(
        join(directory, "decode.ts"),
        source.replace('decodeURIComponent("%")', 'throw new Error("odd")'),
      );
      const thrown = runCli(directory, ["-strictThrows", "decode.ts"]);
      expect(thrown.stdout).toMatch(/odd/);
      expect(thrown.status).toBe(status);
    });
  });

  describe("exits as a check it can't finish where a call reads what tla-ts leaves out", () => {
    const RANDOM =
      '"tla-ts can\'t read a value made from Math.random, which the host picks at random"';

    it("exits 75 where a call reads Math.random's draw, which Node returns", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "roll.ts"),
        "export const roll = (side: 0 | 1) => Math.random() + side;\n",
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { roll } from "./roll.ts"; roll(0); roll(1);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "roll.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(RANDOM);
    });

    it("exits 10 where the call throws, as Node's call does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "roll.ts"),
        'export const roll = (side: 0 | 1) => {\n  if (side === 1) throw new Error("rolled one");\n  return side;\n};\n',
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { roll } from "./roll.ts"; roll(0); roll(1);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: rolled one");
      const result = runCli(directory, ["-strictThrows", "roll.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"rolled one"');
    });

    it.each(["strict", "allowed", "absent"])(
      "checks ReadableStream with the preceding throw %s",
      (mode) => {
        const directory = copyFixtures("passing");
        const hasThrow = mode !== "absent";
        writeFileSync(
          join(directory, "stream.ts"),
          `${
            hasThrow
              ? 'export const isStream = (input: 0 | 1) => {\n  if (input === 0) throw new Error("input throws: zero");\n  return false;\n};\n'
              : ""
          }export const openReadable = () => new ReadableStream({ start(controller) { controller.close(); } });\n`,
        );
        writeFileSync(
          join(directory, "calls.ts"),
          `import { openReadable${hasThrow ? ", isStream" : ""} } from "./stream.ts";\nopenReadable();\n${hasThrow ? "isStream(0);\n" : ""}`,
        );
        const node = runNode(directory, "calls.ts");
        expect(node.status).toBe(hasThrow ? 1 : 0);
        if (hasThrow) expect(node.stderr).toContain("Error: input throws: zero");
        const result = runCli(
          directory,
          mode === "allowed" ? ["stream.ts"] : ["-strictThrows", "stream.ts"],
        );
        if (hasThrow) {
          expect(result.stdout).toContain(
            mode === "strict"
              ? '"isStream throws: input throws: zero"'
              : '"isStream throws (not a violation): input throws: zero"',
          );
        }
        expect(result.stdout).toContain("tla-ts can't run the host's ReadableStream");
        expect(result.status).toBe(mode === "strict" ? 10 : 75);
      },
    );

    it("keeps the limit exit code after a postcondition module prints a call", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "stream.ts"),
        "export const openReadable = () => new ReadableStream({ start(controller) { controller.close(); } });\n",
      );
      writeFileSync(
        join(directory, "calls.ts"),
        'import { openReadable } from "./stream.ts";\nopenReadable();\n',
      );
      writeFileSync(
        join(directory, "Log.tla"),
        `---- MODULE Log ----
EXTENDS TLC
Show == PrintT("openReadable throws: example") /\\ PrintT([function |-> "openReadable", arguments |-> <<>>])
====
`,
      );
      expect(runNode(directory, "calls.ts").status).toBe(0);
      const result = runCli(directory, [
        "-strictThrows",
        "-postCondition",
        "Log!Show",
        "stream.ts",
      ]);
      expect(result.stdout).toContain('"openReadable throws: example"');
      expect(result.stdout).toContain('function |-> "openReadable"');
      expect(result.stdout).toContain("arguments |-> <<>>");
      expect(result.stdout).toContain("tla-ts can't run the host's ReadableStream");
      expect(result.status).toBe(75);
    });
  });

  describe.each([
    [
      "a comment",
      "// comment\nlet t: ReturnType<typeof setTimeout> | null = null;\nexport const start = (): void => {\n  if (t === null) t = setTimeout(() => {}, 10);\n};\n",
      3,
    ],
    [
      "export on the same line",
      "export const start = (): void => { if (t === undefined) t = setTimeout(() => {}, 10); };\nlet t: ReturnType<typeof setTimeout> | undefined;\n",
      1,
    ],
    [
      "a list of exports",
      "export {\n  start,\n};\nlet t: ReturnType<typeof setTimeout> | undefined;\nconst start = (): void => {\n  if (t === undefined) t = setTimeout(() => {}, 10);\n};\n",
      5,
    ],
  ])(
    "keeps the value of setTimeout and runs the timer of a delay, after %s",
    (_label, source, line) => {
      const runStart = (directory: string) =>
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `const { start } = await import("./timer.ts");\nstart();\n`,
          ],
          { cwd: directory, encoding: "utf8" },
        );

      it("agrees with Node", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "timer.ts"), source);
        const node = runStart(directory);
        expect([node.status, node.stderr]).toEqual([0, ""]);
        const result = runCli(directory, ["-strictThrows", "timer.ts"]);
        expect(getExit(result)).toEqual([0, ""]);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
      });

      it("fails where the timer's callback throws, as Node does", () => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "timer.ts"),
          source.replace("() => {}", '() => {\n    throw new Error("tick");\n  }'),
        );
        const node = runStart(directory);
        expect(node.status).toBe(1);
        expect(node.stderr).toContain("Error: tick");
        const result = runCli(directory, ["-strictThrows", "timer.ts"]);
        expect(result.status).toBe(14);
        expect(result.stdout).toContain(
          `the second argument was:\n"start throws: tick (arguments <<>>, at timer.ts:${line})"\n`,
        );
      });
    },
  );

  describe("reports each export that throws, with its own message, where -strictThrows fails on any throw", () => {
    const getModel = (secondThrows: string) =>
      `export const first = (n: 0 | 1 | 2) => {\n  if (n === 1) throw new Error("first " + n);\n  return n;\n};\nexport const second = (flag: boolean) => {\n  if (${secondThrows}) throw new RangeError("second " + flag);\n  return flag;\n};\nexport const third = (n: 0 | 1) => n + 1;\n`;
    const runInNode = (directory: string, call: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", `import * as m from "./three.ts"; ${call};`],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "three.ts"), getModel("!flag"));
      expect(runInNode(directory, "m.first(1)").stderr).toContain("Error: first 1");
      expect(runInNode(directory, "m.second(false)").stderr).toContain("RangeError: second false");
      expect(runInNode(directory, "m.third(0); m.third(1)").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "three.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        '"first throws: first 1"\n[function |-> "first", arguments |-> <<1>>, at |-> "three.ts:1"]\n"second throws: second false"\n[function |-> "second", arguments |-> <<FALSE>>, at |-> "three.ts:5"]\n',
      );
      expect(result.stdout).not.toContain("third throws");
      expect(result.stdout).toContain('the second argument was:\n"first 1"');
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "three.ts"), getModel("false"));
      expect(runInNode(directory, "m.second(false); m.second(true)").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "three.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"first throws: first 1"');
      expect(result.stdout).not.toContain("second throws");
    });
  });

  describe("runs the eval string that only one argument of an export builds", () => {
    const getModel = (thrown: number) =>
      `export const pick = (code: 0 | 1 | 2) => {\n  const value = code === 2 ? (0, eval)("10 + " + code) : code;\n  if (value === ${thrown}) throw new Error("pick " + value);\n  return value;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import * as m from "./pick.ts"; m.pick(0); m.pick(1); m.pick(2);',
        ],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(12));
      expect(runInNode(directory).stderr).toContain("Error: pick 12");
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"pick throws: pick 12"');
      expect(result.stdout).not.toContain("tla-ts can't");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(13));
      expect(runInNode(directory).status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain("pick throws");
    });
  });

  describe("runs an eval that an export calls through a value it keeps", () => {
    const getModel = (thrown: number) =>
      `export const pick = (code: 0 | 1) => {\n  const runners = [eval];\n  const value = runners[0]("10 + " + code);\n  if (value === ${thrown}) throw new Error("pick " + value);\n  return value;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import * as m from "./keep.ts"; m.pick(0); m.pick(1);'],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "keep.ts"), getModel(11));
      expect(runInNode(directory).stderr).toContain("Error: pick 11");
      const result = runCli(directory, ["-strictThrows", "keep.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"pick throws: pick 11"');
      expect(result.stdout).not.toContain("tla-ts can't");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "keep.ts"), getModel(12));
      expect(runInNode(directory).status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "keep.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain("pick throws");
    });
  });

  describe("fails a check only where the engine raises a TypeError, a RangeError or a ReferenceError, and notes other throws", () => {
    const getModel = (missing: string) =>
      `export const parse = (text: "a" | "b") => {\n  if (text === "a") throw new TypeError("bad " + text);\n  return text;\n};\nexport const decode = (flag: boolean) => (flag ? JSON.parse("{") : 0);\nexport const read = (flag: boolean) => {\n  const value = (flag ? { x: 1 } : ${missing}) as { x: number };\n  return value.x;\n};\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import * as m from "./faults.ts";
          const calls = [() => m.parse("a"), () => m.parse("b"), () => m.decode(true), () => m.decode(false), () => m.read(true), () => m.read(false)];
          const thrown = calls.flatMap((call) => { try { call(); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } });
          console.log(JSON.stringify(thrown));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
    const NOTES = [
      '"parse throws (not a violation): bad a"',
      `"decode throws (not a violation): SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)"`,
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "faults.ts"), getModel("{ x: 2 }"));
      expect(getThrown(directory)).toBe(
        JSON.stringify([
          "TypeError: bad a",
          "SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)",
        ]),
      );
      const result = runCli(directory, ["faults.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "faults.ts"), getModel("undefined"));
      expect(JSON.parse(getThrown(directory))).toContain(
        "TypeError: Cannot read properties of undefined (reading 'x')",
      );
      const result = runCli(directory, ["faults.ts"]);
      expect(result.status).toBe(10);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain(
        `the second argument was:\n"TypeError: Cannot read properties of undefined (reading 'x')"`,
      );
    });

    it("fails on the program's own throw with -strictThrows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "faults.ts"), getModel("{ x: 2 }"));
      const result = runCli(directory, ["-strictThrows", "faults.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"parse throws: bad a"');
      expect(result.stdout).toContain('the second argument was:\n"bad a"');
    });
  });

  describe("calls a dual or a named function type's const by the signature it notes", () => {
    const getModel = (last: number) =>
      `type Bit = 0 | 1;\ninterface Compare<A> {\n  (self: A, that: A): -1 | 0 | 1;\n}\nconst dual = <F>(arity: number, body: (self: Bit, that: Bit) => number): F =>\n  ((...args: Bit[]) => (args.length >= arity ? body(args[0], args[1]) : (self: Bit) => body(self, args[0]))) as F;\nexport const add: {\n  (that: Bit): (self: Bit) => number;\n  (self: Bit, that: Bit): number;\n} = dual(2, (self: Bit, that: Bit) => {\n  if (self === 1 && that === ${last}) throw new Error("add " + self + that);\n  return self + that;\n});\nconst compare = (self: Bit, that: Bit): -1 | 0 | 1 => (self < that ? -1 : self > that ? 1 : 0);\nexport const Order: Compare<Bit> = compare;\n`;
    const NOTES = [
      "tla-ts calls add by its data-first signature (self: Bit, that: Bit): number, which dual dispatches to by its arity, 2",
      "tla-ts calls Order by its type's signature (self: Bit, that: Bit): 0 | 1 | -1",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dual.ts"), getModel(2));
      expect(runNode(directory, "dual.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "dual.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dual.ts"), getModel(1));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { add } from "./dual.ts"; add(1, 1);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: add 11");
      const result = runCli(directory, ["-strictThrows", "dual.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTES[0]);
      expect(result.stdout).toContain('the second argument was:\n"add 11"');
    });
  });

  it("checks a program whose text holds TLA+ that binds a name the runtime defines", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "quoted.ts"),
      '// F(a) == LET L == 1 IN a\nif ([1, 2].length !== 2) throw new Error("length");\n',
    );
    expect(runNode(directory, "quoted.ts").status).toBe(0);
    const result = runCli(directory, ["quoted.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  it("reports a program file that doesn't exist instead of crashing", () => {
    const directory = copyFixtures("passing");
    const result = runCli(directory, ["missing.ts"]);
    expect(result.status).toBe(255);
    expect(result.stderr).toContain("TlaTypeScriptError: Can't read missing.ts");
    expect(result.stderr).not.toContain("tla-ts crashed");
  });

  it("reports a loop whose iterations repeat a state, which Node runs forever", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "endless.ts"),
      "export const shrink = (values: number[], size: number) => {\n  while (values.length > size) values.pop();\n  return values.length;\n};\n",
    );
    const result = runCli(directory, ["endless.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      'the second argument was:\n"A loop never ends: its iterations repeat a state"',
    );
  });

  describe("a loop that only adds to an array, which fills Node's heap", () => {
    const note =
      "tla-ts calls no fill: the loop on line 3 of lib.ts repeats the same turn and only adds to an array, until Node throws or runs out of memory";
    const runHead = (items: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "lib.ts"),
        "export const repeat = (value: unknown) => {\n  const out: unknown[] = [];\n  while (true) out.push(value);\n};\n",
      );
      writeFileSync(
        join(directory, "endless.ts"),
        `import { repeat } from "./lib.ts";\n\nexport const fill = () => repeat({});\n\nexport const head = (isEmpty: boolean) => (isEmpty ? ${items} : [1])[0].toFixed();\n`,
      );
      return runCli(directory, ["endless.ts"]);
    };

    it("skips the export that runs it and passes the other", () => {
      const result = runHead("[2]");
      expect(result.stdout + result.stderr).toContain(note);
      expect(result.status).toBe(0);
    });

    it("skips the export that runs it and rejects the other", () => {
      const result = runHead("[]");
      expect(result.stdout + result.stderr).toContain(note);
      expect(result.stdout).toContain("Cannot read properties of undefined (reading 'toFixed')");
      expect(result.status).toBe(10);
    });

    it.each([[[]], [["-workers", "2"]], [["-simulate", "num=1"]], [["-dfid", "3"]]])(
      "stops the check with %j where a step runs it",
      (flags: string[]) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "step.ts"),
          "let count = 0;\nexport const fill = () => {\n  const out: object[] = [];\n  while (count === 1) out.push({});\n  count++;\n};\nexport const isSmall = () => count < 2;\n",
        );
        const result = runCli(directory, [...flags, "step.ts"]);
        expect(result.stderr).toContain(
          "TlaEndlessLoopError: tla-ts can't finish a call: the loop on line 4 of step.ts repeats the same turn and only adds to an array",
        );
        expect(result.status).toBe(255);
      },
    );

    it("stops the check where an async function runs it after an await", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "step.ts"),
        "let count = 0;\nexport const fill = async () => {\n  await null;\n  const out: object[] = [];\n  while (count === 1) out.push({});\n  count++;\n};\nexport const isSmall = () => count < 2;\n",
      );
      const result = runCli(directory, ["step.ts"]);
      expect(result.stderr).toContain(
        "TlaEndlessLoopError: tla-ts can't finish a call: the loop on line 5 of step.ts repeats the same turn and only adds to an array",
      );
      expect(result.status).toBe(255);
    });

    describe("in a run of several files", () => {
      const REPEAT = `export const repeat = (value: 0 | 1): number[] => {
  const out: number[] = [];
  while (value === 1) out.push(value);
  return out;
};
`;
      const FILES = {
        "skip.ts": `${REPEAT}export const double = (value: 0 | 1): number => value * 2;\n`,
        "wrong.ts": `${REPEAT}export const head = (isEmpty: boolean) => (isEmpty ? [] : [1])[0].toFixed();\n`,
        "half.ts": "export const half = (value: 0 | 2): number => value / 2;\n",
      };
      const runFiles = (args: string[]) => {
        const directory = copyFixtures("passing");
        for (const [file, text] of Object.entries(FILES)) {
          writeFileSync(join(directory, file), text);
        }
        const result = runCli(directory, args);
        return {
          exit: getExit(result),
          lines: result.stdout.match(
            /^(?:Checking .*|TLC2 Version|Starting|tla-ts .*|Error: Evaluating assumption|Model checking completed)/gm,
          ),
        };
      };
      const getNote = (file: string) =>
        `tla-ts calls no repeat: the loop on line 3 of ${file} repeats the same turn and only adds to an array, until Node throws or runs out of memory`;
      const SKIP = [
        "Checking skip.ts",
        getNote("skip.ts"),
        "TLC2 Version",
        "Starting",
        "Model checking completed",
        "tla-ts checks 1 of the 2 functions that skip.ts exports: the lines above say why it calls none of the others",
      ];
      const WRONG = [
        "Checking wrong.ts",
        getNote("wrong.ts"),
        "TLC2 Version",
        "Starting",
        "Error: Evaluating assumption",
      ];
      const HALF = ["Checking half.ts", "TLC2 Version", "Starting", "Model checking completed"];

      describe.each([[[]], [["-workers", "1"]], [["-shared"]], [["-shared", "-workers", "1"]]])(
        "with %j",
        (flags: string[]) => {
          it("skips the export and checks the file after it", () => {
            expect(runFiles([...flags, "skip.ts", "half.ts"])).toEqual({
              exit: [0, ""],
              lines: [...SKIP, ...HALF],
            });
          });

          it("skips the export and rejects the other in the last file", () => {
            expect(runFiles([...flags, "half.ts", "wrong.ts"])).toEqual({
              exit: [10, ""],
              lines: [...HALF, ...WRONG],
            });
          });
        },
      );

      it("skips the export of each file", () => {
        expect(runFiles(["wrong.ts", "skip.ts"])).toEqual({
          exit: [10, ""],
          lines: [...WRONG, ...SKIP],
        });
      });
    });
  });

  it("checks a hash mix as a function that leaves the program's state as it was", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "hash.ts"),
      `const sharedState = new Uint32Array(3);

const mix = (state: Uint32Array) => {
  let a = state[0];
  let b = state[1];
  let c = state[2];
  a = ((a - b - c) ^ (c >>> 13)) >>> 0;
  b = ((b - c - a) ^ (a << 8)) >>> 0;
  c = ((c - a - b) ^ (b >>> 13)) >>> 0;
  state[0] = a;
  state[1] = b;
  state[2] = c;
};

export const getMix = (a: number, b: number, c: number) => {
  sharedState[0] = a;
  sharedState[1] = b;
  sharedState[2] = c;
  mix(sharedState);
  const hash = sharedState[2];
  sharedState.fill(0);
  return hash;
};
`,
    );
    writeFileSync(
      join(directory, "mix.ts"),
      'import { getMix } from "./hash.ts";\nexport const mixOnce = (value: number) => getMix(value, 1, 2);\n',
    );
    const result = runCli(directory, ["mix.ts"]);
    expect(result.stdout).toContain("0 states generated, 0 distinct states found");
    expect(result.status).toBe(0);
  });

  describe.each(["e1", "run", "Completed"])(
    "checks an export with the name of an operator or variable of the spec (%s)",
    (name) => {
      const getModel = (last: number) =>
        `export class Tray {\n  readonly item: 0 | 1;\n  constructor(item: 0 | 1) {\n    this.item = item;\n  }\n  get() {\n    return this.item;\n  }\n}\nexport const ${name} = (tray: Tray, more: 0 | 1) => {\n  if (tray.get() + more === ${last}) throw new Error("${name}");\n  return more;\n};\nexport const Shown = (tray: Tray) => tray.get();\n`;

      it("agrees with Node", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "tray.ts"), getModel(3));
        expect(runNode(directory, "tray.ts").status).toBe(0);
        const result = runCli(directory, ["-strictThrows", "tray.ts"]);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(`tla-ts calls ${name} with Tray := new Tray(item)`);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
      });

      it("rejects another result", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "tray.ts"), getModel(2));
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `import { Tray, ${name} } from "./tray.ts"; ${name}(new Tray(1), 1);`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stderr).toContain(`Error: ${name}`);
        const result = runCli(directory, ["-strictThrows", "tray.ts"]);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain(`"${name} throws: ${name}"`);
      });
    },
  );

  it("shows only the message of the first value that throws", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "shout.ts"),
      'export const shout = (loud: boolean): number => {\n  throw new Error(loud ? "loud \\u00e9" : "quiet");\n};\n',
    );
    const result = runCli(directory, ["-strictThrows", "shout.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain('"shout throws: quiet"');
    expect(result.stdout).not.toContain("can't show a string");
  });

  describe("calls a generic export with an iterable and a callback by the values its note states", () => {
    const getModel = (limit: number) =>
      `export const count = <A>(self: Iterable<A>, predicate: (a: A) => boolean): number => {\n  let found = 0;\n  for (const a of self) if (predicate(a)) found += 1;\n  if (found === ${limit}) throw new Error("count " + found);\n  return found;\n};\n`;
    const NOTE =
      "tla-ts calls count with A := {0, 1, 2}; iterables as arrays up to length 3; callbacks as tables of their first argument";
    // Every message that count throws in Node over those values, in order.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { count } from "./count.ts";
          const values = [0, 1, 2];
          const arrays = [0, 1, 2, 3].flatMap((length) => Array.from({ length: 3 ** length }, (_, code) => Array.from({ length }, (_, index) => Math.floor(code / 3 ** index) % 3)));
          const tables = Array.from({ length: 8 }, (_, code) => values.map((value) => Math.floor(code / 2 ** value) % 2 === 1));
          const thrown = new Set();
          for (const array of arrays) for (const table of tables) {
            try { count(array, (key) => table[values.indexOf(key)]); } catch (error) { thrown.add(error.message); }
          }
          console.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(4));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["-strictThrows", "count.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(3));
      expect(getThrown(directory)).toBe('["count 3"]');
      const result = runCli(directory, ["-strictThrows", "count.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"count throws: count 3"');
    });
  });

  describe("calls an export with a callback that returns nothing", () => {
    const getModel = (expected: string) =>
      `type Listener = (value: 0 | 1) => void;\nexport const notify = (value: 0 | 1, first: Listener, second: Listener): number => {\n  const listeners = new Set([first, second]);\n  let shown = String(listeners.size);\n  for (const listener of listeners) shown += " " + String(listener(value)) + " " + listener.length;\n  if (first !== second && shown !== "${expected}") throw new Error(shown);\n  return value;\n};\n`;
    const NOTE = "tla-ts calls notify with callbacks as tables of their first argument";
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { notify } from "./notify.ts";
          const thrown = new Set();
          for (const value of [0, 1]) {
            try { notify(value, (key) => {}, (key) => {}); } catch (error) { thrown.add(error.message); }
          }
          console.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "notify.ts"), getModel("2 undefined 1 undefined 1"));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["-strictThrows", "notify.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`${NOTE}\n`);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "notify.ts"), getModel("1 undefined 1"));
      expect(getThrown(directory)).toBe('["2 undefined 1 undefined 1"]');
      const result = runCli(directory, ["-strictThrows", "notify.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('"notify throws: 2 undefined 1 undefined 1"');
    });
  });

  describe("calls an export with a callback of no argument by each value it returns", () => {
    const getModel = (limit: number) =>
      `export const orElse = (value: 0 | 1 | undefined, fallback: () => 0 | 1 | 2): number => {\n  const result = value === undefined ? fallback() : value;\n  if (result === ${limit}) throw new Error("fallback " + result);\n  return result;\n};\n`;
    const NOTE = "tla-ts calls orElse with callbacks as tables of no argument";
    // Every message that orElse throws in Node over those values.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { orElse } from "./lazy.ts";
          const thrown = new Set();
          for (const value of [0, 1, undefined]) for (const result of [0, 1, 2]) {
            try { orElse(value, () => result); } catch (error) { thrown.add(error.message); }
          }
          console.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "lazy.ts"), getModel(3));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["-strictThrows", "lazy.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`${NOTE}\n`);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "lazy.ts"), getModel(2));
      expect(getThrown(directory)).toBe('["fallback 2"]');
      const result = runCli(directory, ["-strictThrows", "lazy.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(`${NOTE}\n`);
      expect(result.stdout).toContain('"orElse throws: fallback 2"');
    });
  });

  describe("calls a generic export with smaller values where its argument lists are too many", () => {
    const getModel = (limit: number) =>
      `export const pair = <A, B>(xs: Iterable<A>, ys: Iterable<B>, f: (a: A) => B): number => {\n  let found = 0;\n  for (const x of xs) for (const y of ys) if (f(x) === y) found += 1;\n  if (found === ${limit}) throw new Error("pair " + found);\n  return found;\n};\n`;
    const NOTE =
      "tla-ts calls pair with A := {0, 1}; B := {0, 1}; iterables as arrays up to length 2; callbacks as tables of their first argument";
    // Every message that pair throws in Node over those values.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { pair } from "./pair.ts";
          const values = [0, 1];
          const arrays = [[], [0], [1], [0, 0], [0, 1], [1, 0], [1, 1]];
          const tables = [[0, 0], [0, 1], [1, 0], [1, 1]];
          const thrown = new Set();
          for (const xs of arrays) for (const ys of arrays) for (const table of tables) {
            try { pair(xs, ys, (key) => table[values.indexOf(key)]); } catch (error) { thrown.add(error.message); }
          }
          console.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(5));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(4));
      expect(getThrown(directory)).toBe('["pair 4"]');
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"pair throws: pair 4"');
    });
  });

  describe("checks each export with the array lengths that fit its argument lists", () => {
    const getModel = (offset: number) =>
      `type Rows<A> = readonly (readonly A[])[];\nexport const height = <A>(rows: Rows<A>) => {\n  if (rows.length === ${2 + offset}) throw new Error("height " + rows.length);\n  return rows.length;\n};\nexport const total = <A>(first: Rows<A>, second: Rows<A>, third: Rows<A>) => {\n  const size = first.length + second.length + third.length;\n  if (size === ${3 + offset}) throw new Error("total " + size);\n  return size;\n};\n`;
    const runInNode = (directory: string, call: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", `import { height, total } from "./rows.ts"; ${call}`],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node at both limits", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rows.ts"), getModel(1));
      expect(
        runInNode(directory, "console.log(height([[0], [1]]), total([[0]], [[0]], [[0]]));").stdout,
      ).toBe("2 3\n");
      const result = runCli(directory, ["-strictThrows", "rows.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls height with A := {0, 1}; arrays up to length 2",
      );
      expect(result.stdout).toContain("tla-ts calls total with A := {0}; arrays up to length 1");
    });

    it("reports both throws that Node reaches at those limits", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rows.ts"), getModel(0));
      expect(runInNode(directory, "height([[0], [1]]);").stderr).toContain("Error: height 2");
      expect(runInNode(directory, "total([[0]], [[0]], [[0]]);").stderr).toContain(
        "Error: total 3",
      );
      const result = runCli(directory, ["-strictThrows", "rows.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"height throws: height 2"');
      expect(result.stdout).toContain('"total throws: total 3"');
    });
  });

  describe("calls an export with a value that the module's constructor makes", () => {
    const getModel = (limit: number) =>
      `export interface Cents {\n  readonly amount: number;\n  pipe(): unknown;\n}\nexport const make = (amount: number): Cents => {\n  if (amount < 0) throw new RangeError("negative " + amount);\n  return { amount, pipe: () => amount };\n};\nexport const fromBig = (amount: bigint): Cents => make(Number(amount));\nexport const half = (self: Cents): number => {\n  if (self.amount % 2 === 1 && self.amount > ${limit}) throw new Error("odd " + self.amount);\n  return self.amount / 2;\n};\n`;
    const NOTE = "tla-ts calls half with Cents := make(amount), fromBig(amount)";
    // Every message that half throws in Node over those values, in order.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { make, fromBig, half } from "./cents.ts";
          const values = [-3, -2, -1, 0, 1, 2, 3].flatMap((amount) => [() => make(amount), () => fromBig(BigInt(amount))]).flatMap((construct) => { try { return [construct()]; } catch { return []; } });
          const thrown = new Set();
          for (const value of values) { try { half(value); } catch (error) { thrown.add(error.message); } }
          console.log(JSON.stringify([values.length, ...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cents.ts"), getModel(3));
      expect(getThrown(directory)).toBe("[8]");
      const result = runCli(directory, ["-strictThrows", "cents.ts"]);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"make throws: negative -3"');
      expect(result.stdout).not.toContain("half throws");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cents.ts"), getModel(1));
      expect(getThrown(directory)).toBe('[8,"odd 3"]');
      const result = runCli(directory, ["-strictThrows", "cents.ts"]);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"half throws: odd 3"');
    });
  });

  describe("calls an export with the values that an imported module's constructor makes of an object with methods", () => {
    const COUNTER =
      "export interface Counter<A> {\n  readonly label: A;\n  next(): number;\n}\nexport const make = <A>(label: A, start: 0 | 1): Counter<A> => {\n  let count = start;\n  return { label, next: () => (count += 1) };\n};\n";
    const getModel = (first: number) =>
      `import * as Counter from "./counter.ts";\nexport const advance = (counter: Counter.Counter<string>): number => {\n  const first = counter.next();\n  const step = counter.next() - first;\n  const found = (counter.label === "b" && first === ${first} ? undefined : { step }) as { step: number };\n  return found.step;\n};\n`;
    const NOTE = "tla-ts calls advance with Counter<string> := Counter.make(label, start)";
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { make } from "./counter.ts";
          import { advance } from "./advance.ts";
          const thrown = ["", "a", "b"].flatMap((label) => [0, 1].flatMap((start) => { try { advance(make(label, start)); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify(thrown));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
    const writeModel = (first: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(join(directory, "counter.ts"), COUNTER);
      writeFileSync(join(directory, "advance.ts"), getModel(first));
      return directory;
    };

    it("agrees with Node", () => {
      const directory = writeModel(3);
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["advance.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModel(2);
      const fault = "TypeError: Cannot read properties of undefined (reading 'step')";
      expect(getThrown(directory)).toBe(JSON.stringify([fault]));
      const result = runCli(directory, ["advance.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("calls an export of an unknown parameter with one value of each kind", () => {
    const getModel = (guard: string) =>
      `export const count = (value: unknown) =>\n  typeof value === "object"${guard} ? Object.keys(value as object).length : 0;\n`;
    const NOTE = 'tla-ts calls count with unknown := undefined, null, 0, "", true, {}, []';
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { count } from "./count.ts";
          const thrown = [undefined, null, 0, "", true, {}, []].flatMap((value) => { try { count(value); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } });
          console.log(JSON.stringify(thrown));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(" && value !== null"));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["count.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(""));
      const fault = "TypeError: Cannot convert undefined or null to object";
      expect(getThrown(directory)).toBe(JSON.stringify([fault]));
      const result = runCli(directory, ["count.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("spreads a rest parameter's list into a call's arguments, as Node's caller does", () => {
    const getModel = (length: number) =>
      `export const count = (first: "" | "a", ...rest: (0 | 1)[]) => {\n  const found = (rest.length === ${length} && rest.every((value) => value === 1) ? undefined : { rest }) as { rest: unknown[] };\n  return first.length + found.rest.length;\n};\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { count } from "./rest.ts";
          const lists = [[]];
          for (let length = 1; length <= 3; length += 1) lists.push(...lists.filter((list) => list.length === length - 1).flatMap((list) => [[...list, 0], [...list, 1]]));
          const thrown = ["", "a"].flatMap((first) => lists.flatMap((list) => { try { count(first, ...list); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify([lists.length, ...new Set(thrown)]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rest.ts"), getModel(4));
      expect(getThrown(directory)).toBe("[15]");
      const result = runCli(directory, ["rest.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rest.ts"), getModel(3));
      const fault = "TypeError: Cannot read properties of undefined (reading 'rest')";
      expect(getThrown(directory)).toBe(JSON.stringify([15, fault]));
      const result = runCli(directory, ["rest.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });

    it.each([
      ["t.length !== 2", "[]"],
      ["t[0] === 1 && t[1] === 0", '["pair"]'],
    ])(
      "spreads a tuple rest parameter by position, as Node does where it throws on %s",
      (condition, thrown) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "rest.ts"),
          `export const pair = (...t: [0 | 1, 0 | 1]) => {\n  if (${condition}) throw new Error("pair");\n  return t[0] + t[1];\n};\n`,
        );
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `import { pair } from "./rest.ts";
          const thrown = [[0, 0], [0, 1], [1, 0], [1, 1]].flatMap((list) => { try { pair(...list); return []; } catch (error) { return [error.message]; } });
          console.log(JSON.stringify(thrown));`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stdout.trim()).toBe(thrown);
        const result = runCli(directory, ["-strictThrows", "rest.ts"]);
        expect(result.status).toBe(thrown === "[]" ? 0 : 10);
        expect(result.stdout).toContain(
          thrown === "[]"
            ? "Model checking completed. No error has been found."
            : '"pair throws: pair"',
        );
      },
    );

    it.each([
      ["tail[1] === 2", "[]"],
      ["tail[1] === 1", '["sum"]'],
    ])(
      "lists a rest parameter after a parameter of its element type, as Node does where it throws on %s",
      (condition, thrown) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "rest.ts"),
          `export const sum = (head: 0 | 1, ...tail: [0 | 1, 0 | 1]) => {\n  if (head === 1 && tail[0] === 1 && ${condition}) throw new Error("sum");\n  return head + tail[0] + tail[1];\n};\n`,
        );
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `import { sum } from "./rest.ts";
          const bits = [0, 1];
          const thrown = bits.flatMap((head) => bits.flatMap((first) => bits.flatMap((second) => { try { sum(head, first, second); return []; } catch (error) { return [error.message]; } })));
          console.log(JSON.stringify(thrown));`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stdout.trim()).toBe(thrown);
        const result = runCli(directory, ["-strictThrows", "rest.ts"]);
        expect(result.status).toBe(thrown === "[]" ? 0 : 10);
        expect(result.stdout).toContain(
          thrown === "[]"
            ? "Model checking completed. No error has been found."
            : '"sum throws: sum"',
        );
      },
    );

    it("stops at a rest parameter whose elements it can't list, though the module builds the list", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "rest.ts"),
        "export const tuple = <T extends ReadonlyArray<any>>(...t: T): T => t;\n",
      );
      const result = runCli(directory, ["rest.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts calls no tuple: its parameter t takes values it can't list: any isn't finite",
      );
    });
  });

  describe("notes an engine's error that the function's JSDoc says it throws, and fails on another", () => {
    const getModel = (documentation: string) =>
      `${documentation}\nexport const divide = (a: bigint, b: bigint) => a / b;\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { divide } from "./divide.ts"; divide(1n, 0n);'],
        { cwd: directory, encoding: "utf8" },
      );

    it.each([
      ["a sentence", "/**\n * Divides a by b.\n *\n * Throws a `RangeError` when b is 0n.\n */"],
      ["a @throws tag", "/**\n * @throws {RangeError} when b is 0n\n */"],
    ])("agrees with Node where %s documents it", (_kind, documentation) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "divide.ts"), getModel(documentation));
      expect(runInNode(directory).stderr).toContain("RangeError: Division by zero");
      const result = runCli(directory, ["divide.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        '"divide throws (not a violation): RangeError: Division by zero"',
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "divide.ts"),
        getModel("/**\n * @throws {TypeError} when a isn't a bigint\n */"),
      );
      expect(runInNode(directory).stderr).toContain("RangeError: Division by zero");
      const result = runCli(directory, ["divide.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('the second argument was:\n"RangeError: Division by zero"');
    });

    it("fails on any error where a @throws {never} tag says the function throws none", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "divide.ts"),
        '/**\n * @throws {never}\n */\nexport const divide = (a: bigint, b: bigint) => {\n  if (b === 0n) throw new Error("can\'t divide by zero");\n  return a / b;\n};\n',
      );
      expect(runInNode(directory).stderr).toContain("Error: can't divide by zero");
      const result = runCli(directory, ["divide.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        '"divide throws: can\'t divide by zero"\n[ function |-> "divide",\n  arguments |-> <<[bigint |-> -3], [bigint |-> 0]>>,\n  at |-> "divide.ts:4" ]',
      );
      expect(result.stdout).toContain('the second argument was:\n"can\'t divide by zero"');
    });
  });

  describe("notes where a function returns a value outside its declared return type", () => {
    const MAPPED_TYPES = `interface Point { x: 1 | 2; y: "a" }
type Same<T> = { [K in keyof T]: T[K] };
type Texts<T> = { [K in keyof T]: string };
type Getters<T> = { [K in keyof T as \`get\${string & K}\`]: T[K] };
`;
    const getReturned = (directory: string, file: string, call: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import * as module from "./${file}"; console.log(JSON.stringify(module.${call}) ?? "undefined");`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it.each([
      [
        "first.ts",
        "export const first = (xs: string[]): string => xs[0];\n",
        "first([])",
        "undefined",
        '"first returns undefined, outside its declared return type string"',
      ],
      [
        "point.ts",
        "export interface Point { x: number; y: number }\nexport const point = (x: number): Point => ({ x }) as Point;\n",
        "point(-3)",
        '{"x":-3}',
        '"point returns an object whose y is undefined, outside its declared return type Point"',
      ],
      [
        "pick.ts",
        'export const pick = (x: string): "a" | "b" => x as "a" | "b";\n',
        'pick("")',
        '""',
        '"pick returns \\"\\", outside its declared return type \\"a\\" | \\"b\\""',
      ],
      [
        "first.js",
        "/** @param {string[]} xs @returns {string} */\nexport const first = (xs) => xs[0];\n",
        "first([])",
        "undefined",
        '"first returns undefined, outside its declared return type string"',
      ],
      [
        "cast.ts",
        "export const cast = <T>(value: T): T => ({ value }) as T;\n",
        "cast(0)",
        '{"value":0}',
        '"cast returns an object, outside its declared return type T for T = number"',
      ],
      [
        "wrap.ts",
        "export const wrap = <T>(value: T): { value: T }[] => [{ value: String(value) as T }];\n",
        "wrap(0)",
        '[{"value":"0"}]',
        '"wrap returns an array whose [0].value is \\"0\\", outside its declared return type { value: T }[] for T = number"',
      ],
      [
        "swap.ts",
        "export const swap = <A, B extends { id: 1 | 2 }>(left: A, right: B): [A, B] => [left, { size: right.id }] as unknown as [A, B];\n",
        "swap(0, { id: 1 })",
        '[0,{"size":1}]',
        '"swap returns an array whose [1].id is undefined, outside its declared return type [A, B] for A = number and B = { id: 1 | 2; }"',
      ],
    ])("agrees with Node on %s", (file, source, call, returned, shown) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), source);
      expect(getReturned(directory, file, call)).toBe(returned);
      const result = runCli(directory, [file]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(shown);
    });

    describe.each([
      ["no state", ""],
      ["state", "let ticks = 0;\nexport const tick = () => {\n  if (ticks < 2) ticks++;\n};\n"],
    ])("shows the value of one call in a module with %s", (_kind, state) => {
      it.each(["on", "differential", "off"])("with the step engine %s", (mode) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "label.ts"),
          `${state}interface Named {
  readonly name: string;
  readonly size: number;
}
interface Box {
  size: 2 | 0 | 1;
  used?: true;
}
const getNamed = (box: Box, name: string) => {
  const size = box.used ? "used" : box.size === 0 ? 0 : \`\${name}\${box.size}\`;
  box.used = true;
  return { name, size } as unknown as Named;
};
export const label = (box: Box, name: "b" | "a"): Named => getNamed(box, name);
export const relabel = (box: Box, name: "b" | "a"): Named => getNamed(box, name + name);
export const single = (box: Box): Named => getNamed(box, "one");
export const settle = async (box: Box): Promise<Named> => getNamed(box, "late");
export const same = (box: Box, name: "b" | "a"): Box => box;
`,
        );
        const result = spawnSync(process.execPath, [DIST_CLI, "label.ts"], {
          cwd: directory,
          encoding: "utf8",
          env: { ...process.env, TLA_TS_STEP_ENGINE: mode },
        });
        expect(result.status).toBe(0);
        expect(
          result.stdout.split("\n").filter((line) => line.includes("outside its declared")),
        ).toEqual([
          '"label returns an object whose size is \\"a1\\", outside its declared return type Named"',
          '"relabel returns an object whose size is \\"aa1\\", outside its declared return type Named"',
          '"single returns an object whose size is \\"one1\\", outside its declared return type Named"',
          '"settle resolves to an object whose size is \\"late1\\", outside its declared return type Promise<Named>"',
        ]);
      });
    });

    const CHANNEL = `const TypeId = "~channel";
export interface Variance<Out, Done> {
  readonly _Out: (_: never) => Out;
  readonly _OutDone: (_: never) => Done;
}
export interface Channel<Out, Done> {
  readonly [TypeId]: Variance<Out, Done>;
}
const ChannelProto = { [TypeId]: { _Out: (value: never) => value } };
export const channel = (tag: "a" | "b"): Channel<string, number> =>
  Object.assign(Object.create(ChannelProto), { tag });
`;

    it.each([
      [
        "channel.ts",
        CHANNEL,
        "channel",
        '"_OutDone" in channel("a")["~channel"]',
        "false",
        '"channel returns an object whose [\\"~channel\\"]._OutDone is undefined, outside its declared return type Channel<string, number>"',
      ],
      [
        "logger.ts",
        `const TypeId = "~logger";
export interface Logger {
  readonly [TypeId]: typeof TypeId;
  log(message: string): string;
}
const LoggerProto = {
  [TypeId]: { _Message: (value: unknown) => value },
  log(message: string) {
    return message;
  },
};
export const logger = (prefix: "a" | "b"): Logger => Object.assign(Object.create(LoggerProto), { prefix });
`,
        "logger",
        'typeof logger("a")["~logger"]',
        "object",
        '"logger returns an object whose [\\"~logger\\"] is an object, outside its declared return type Logger"',
      ],
      [
        "bytes.ts",
        `const TypeId = "~brand";
export interface Brand<in out Key extends string> {
  readonly [TypeId]: { readonly [K in Key]: Key };
}
export type Bytes = bigint & Brand<"Bytes">;
export const bytes = (count: 1 | 2): Bytes => BigInt(count) as Bytes;
`,
        "bytes",
        'typeof bytes(1) + " " + ("~brand" in Object(bytes(1)))',
        "bigint false",
        '"bytes returns a BigInt, outside its declared return type Bytes"',
      ],
    ])(
      "notes %s, whose prototype or cast leaves its declared type unmet",
      (file, source, imported, probe, probed, shown) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, file), source);
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `import { ${imported} } from "./${file}"; console.log(${probe});`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stdout.trim()).toBe(probed);
        const result = runCli(directory, [file]);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(shown);
      },
    );

    it("names the first part of a value that is outside its declared type", () => {
      const directory = copyFixtures("passing");
      const source = `const TypeId = "~channel";
interface Channel {
  readonly [TypeId]: { readonly _Out: () => void; readonly _Done: () => void };
}
interface Empty {
  readonly tag: "Empty";
}
interface Streamed {
  readonly tag: "Streamed";
  readonly channel: Channel;
}
export interface Reply {
  readonly status: number;
  readonly body: Empty | Streamed;
}
const out = () => {};
const getReply = (body: unknown) => ({ status: 200, body }) as Reply;
export const lacking = (status: 1 | 2): Reply => ({
  ...getReply({ tag: "Streamed", channel: { [TypeId]: { _Out: out } } }),
  status,
});
export const mistyped = (status: 1 | 2): Reply => ({
  ...getReply({ tag: "Streamed", channel: { [TypeId]: { _Out: out, _Done: 1 } } }),
  status,
});
export const untagged = (status: 1 | 2): Reply => ({ ...getReply({ tag: "Other" }), status });
export const listed = (size: 1 | 2): { sizes: number[] } => ({ sizes: [size, "2"] as number[] });
export const paired = (size: 1 | 2): [string, { size: number }] => ["a", { size: String(size) }] as any;
export const either = (size: 1 | 2): { a: number } | { b: number } => ({ c: size }) as any;
export const streamed = (status: 1 | 2): Reply => ({
  ...getReply({ tag: "Streamed", channel: { [TypeId]: { _Out: out, _Done: out } } }),
  status,
});
export const empty = (status: 1 | 2): Reply => ({ ...getReply({ tag: "Empty" }), status });
`;
      writeFileSync(join(directory, "reply.ts"), source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import * as reply from "./reply.ts";
const getDone = (value) => typeof value.body.channel["~channel"]._Done;
console.log(getDone(reply.lacking(1)), getDone(reply.mistyped(1)), getDone(reply.streamed(1)), reply.untagged(1).body.tag, typeof reply.listed(1).sizes[1], typeof reply.paired(1)[1].size);`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe("undefined number function Other string string");
      const result = runCli(directory, ["reply.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout.split("\n").filter((line) => line.includes(" returns "))).toEqual([
        '"lacking returns an object whose body.channel[\\"~channel\\"]._Done is undefined, outside its declared return type Reply"',
        '"mistyped returns an object whose body.channel[\\"~channel\\"]._Done is 1, outside its declared return type Reply"',
        '"untagged returns an object whose body is an object, outside its declared return type Reply"',
        '"listed returns an object whose sizes[1] is \\"2\\", outside its declared return type { sizes: number[] }"',
        '"paired returns an array whose [1].size is \\"1\\", outside its declared return type [string, { size: number }]"',
        '"either returns an object, outside its declared return type { a: number } | { b: number }"',
      ]);
    });

    it("fails a function that reads a property its type declares but its value lacks", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "channel.ts"),
        `${CHANNEL}export const done = (tag: "a" | "b"): number => channel(tag)["~channel"]._OutDone(undefined as never);\n`,
      );
      const result = runCli(directory, ["channel.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"done throws: TypeError');
    });

    it("passes a function whose declared return type allows what it returns", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "kept.ts"),
        `export class Counter {
  count = 0;
  get double(): number { return this.count * 2; }
}
export type Tree = { value: number; children: Tree[] };
export const maybe = (xs: string[]): string | undefined => xs[0];
export const counter = (count: number): Counter => Object.assign(new Counter(), { count });
export const leaf = (value: number): Tree => ({ value, children: [{ value, children: [] }] });
export const pair = (x: string): [string, ...number[]] => [x, x.length];
export const table = (x: string): Map<string, number> => new Map([[x, 1]]);
export const same = <T>(x: T): T => x;
`,
      );
      const result = runCli(directory, ["kept.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    const GROWING_TYPES = `type Rows<T> = readonly Rows<T[]>[];
type Pair<T> = null | readonly [Pair<T[]>, Pair<() => T>];
type Left<T> = readonly Right<T[]>[];
type Right<T> = readonly Left<T>[];
type Rest<T> = T extends string ? never : T | readonly Rest<T[]>[];
type First<T> = null | readonly [Second<T[]>, Second<() => T>];
type Second<T> = null | readonly [Third<T[]>, Third<() => T>];
type Third<T> = null | readonly [First<T[]>, First<() => T>];
interface Outcome<out A> {
  readonly value?: A;
  isDone(): boolean;
}
`;

    it("passes functions whose declared return types grow without end", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "growing.ts"),
        `${GROWING_TYPES}export const getRows = (): Rows<number> => [[], [[]]];
export const getPair = (): Pair<number> => [null, [null, null]];
export const getLeft = (): Left<number> => [[[]]];
export const getRest = (): Rest<number> => [[2], [[[3]]]];
export const getFirst = (): First<number> => [null, [null, null]];
export const fail = (): Outcome<Rows<number>> => ({ isDone: () => false });
export const decode = (outcome: Outcome<Rows<number>>): number => [outcome.isDone()].length;
`,
      );
      const result = runCli(directory, ["growing.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("tla-ts calls decode with Outcome<Rows<number>> := fail()");
      for (const type of ["Rows", "Pair", "Left", "Rest", "First"]) {
        const note = `tla-ts checks values of the type ${type} only 8 levels deep: it accepts any value nested deeper\n`;
        expect(result.stdout.split(note)).toHaveLength(2);
      }
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it.each([
      [
        "getRows",
        "Rows<number>",
        "[[], [1 as never]]",
        '"getRows returns an array whose [1][0] is 1, outside its declared return type Rows<number>"',
      ],
      [
        "getPair",
        "Pair<number>",
        "[null, 1 as never]",
        '"getPair returns an array whose [1] is 1, outside its declared return type Pair<number>"',
      ],
      [
        "getLeft",
        "Left<number>",
        "[[1 as never]]",
        '"getLeft returns an array whose [0][0] is 1, outside its declared return type Left<number>"',
      ],
      [
        "getRest",
        "Rest<number>",
        '[[2], "a" as never]',
        '"getRest returns an array whose [1] is \\"a\\", outside its declared return type Rest<number>"',
      ],
    ])("reports what %s returns outside a type that grows", (name, type, value, violation) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "growing.ts"),
        `${GROWING_TYPES}export const ${name} = (): ${type} => ${value};\n`,
      );
      const result = runCli(directory, ["growing.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(violation);
    });

    it.each([
      ["nine times", "List<List<List<List<List<List<List<List<List<string>>>>>>>>>", 9],
      ["twelve times through a second alias", "Four<Four<Four<string>>>", 12],
    ])("checks every level of a type that nests one alias %s", (_title, type, depth) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "nested.ts"),
        `type List<T> = readonly T[];
type Four<T> = List<List<List<List<T>>>>;
export const nest = (): ${type} => ${"[".repeat(depth)}1 as never${"]".repeat(depth)};
`,
      );
      const result = runCli(directory, ["nested.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        `"nest returns an array whose ${"[0]".repeat(depth)} is 1, outside its declared return type ${type}"`,
      );
      expect(result.stdout).not.toContain("levels deep");
    });

    it("checks every level of a type whose inner types take no type arguments", () => {
      const directory = copyFixtures("passing");
      const levels = Array.from({ length: 12 }, (_level, index) => index);
      writeFileSync(
        join(directory, "chain.ts"),
        `type List<T> = readonly T[];
${levels.map((level) => `interface Level${level} { next: List<Level${level + 1}> }`).join("\n")}
interface Level12 { value: string }
export const nest = (): Level0 => (${"{ next: [".repeat(12)}{ value: 1 as never }${"] }".repeat(12)});
`,
      );
      const result = runCli(directory, ["chain.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("outside its declared return type Level0");
      expect(result.stdout).not.toContain("levels deep");
    });

    it("says that it cuts a chain of more than eight generic interfaces", () => {
      const directory = copyFixtures("passing");
      const levels = Array.from({ length: 12 }, (_level, index) => index);
      writeFileSync(
        join(directory, "chain.ts"),
        `type List<T> = readonly T[];
${levels.map((level) => `interface Level${level}<T> { next: List<Level${level + 1}<T>> }`).join("\n")}
interface Level12<T> { value: T }
export const nest = (): Level0<string> => (${"{ next: [".repeat(12)}{ value: 1 as never }${"] }".repeat(12)});
`,
      );
      const result = runCli(directory, ["chain.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts checks values of the type List only 8 levels deep: it accepts any value nested deeper\n",
      );
      expect(result.stdout).not.toContain("outside its declared return type");
    });

    it("says that it accepts any value below the eighth level of a type that grows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "growing.ts"),
        `${GROWING_TYPES}export const getRows = (): Rows<number> => [[[[[[[[1 as never]]]]]]]];
export const getThird = (): Rows<number[][]> => [1 as never];
`,
      );
      const result = runCli(directory, ["growing.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts checks values of the type Rows only 8 levels deep: it accepts any value nested deeper\n",
      );
      expect(result.stdout).not.toContain('"getRows returns');
      expect(result.stdout).toContain(
        '"getThird returns an array whose [0] is 1, outside its declared return type Rows<number[][]>"',
      );
    });

    const NESTED_TYPES = `interface Box<T> {
  readonly value: T;
}
interface Chain<T> {
  readonly value: T;
  readonly next?: Chain<T[]>;
}
`;

    it.each([
      [
        "an interface inside itself",
        "Box<Box<number>>",
        "{ value: { value: wrong } }",
        '"make returns an object whose value.value is \\"a\\", outside its declared return type Box<Box<number>>"',
      ],
      [
        "an interface that grows",
        "Chain<number>",
        "{ value: 1, next: { value: wrong } }",
        '"make returns an object whose next.value is \\"a\\", outside its declared return type Chain<number>"',
      ],
    ])("reports a wrong value in %s", (_name, type, value, violation) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "nested.ts"),
        `${NESTED_TYPES}const wrong: any = "a";\nexport const make = (): ${type} => (${value});\n`,
      );
      const result = runCli(directory, ["nested.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(violation);
    });

    it("says how deep it checks an interface that grows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "nested.ts"),
        `${NESTED_TYPES}export const make = (): Chain<number> => ({ value: 1 });\n`,
      );
      const result = runCli(directory, ["nested.ts"]);
      expect(result.status).toBe(0);
      const note =
        "tla-ts checks values of the type Chain only 8 levels deep: it accepts any value nested deeper\n";
      expect(result.stdout.split(note)).toHaveLength(2);
    });

    const GROWN_ARGUMENTS = [
      "T[]",
      "{ readonly x: T }",
      "readonly [T, T]",
      "{ readonly y: T }",
      "{ readonly z: T }",
      "{ readonly w: T }",
    ];
    const getGrownProperties = (name: string) =>
      GROWN_ARGUMENTS.map((type, index) => `readonly next${index}?: ${name}<${type}>;`).join(" ");

    it.each([
      [
        "an interface",
        4,
        `interface Wide<T> { readonly value: T; ${getGrownProperties("Wide")} }`,
        "{ value: 1, next0: { value: [1], next0: { value: [[1]], next0: { value: wrong } } } }",
        "an object whose next0.next0.next0.value is",
      ],
      [
        "two interfaces that hold each other",
        4,
        `interface Wide<T> { readonly value: T; ${getGrownProperties("Other")} }
interface Other<T> { readonly value: T; ${getGrownProperties("Wide")} }`,
        "{ value: 1, next0: { value: wrong } }",
        "an object whose next0.value is",
      ],
      [
        "an alias",
        3,
        `type Wide<T> = { readonly value: T } | readonly [${GROWN_ARGUMENTS.map((type) => `Wide<${type}>?`).join(", ")}];`,
        "[{ value: wrong }]",
        "an array, outside its declared return type Wide<number>",
      ],
    ])(
      "checks fewer levels of %s that grows in six places",
      (_name, levels, types, value, violation) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "wide.ts"),
          `${types}
const wrong: any = "a";
export const make = (): Wide<number> => (${value});
`,
        );
        const result = runCli(directory, ["wide.ts"]);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(
          `tla-ts checks values of the type Wide only ${levels} levels deep: it accepts any value nested deeper\n`,
        );
        expect(result.stdout).toContain(`make returns ${violation}`);
      },
    );

    it("passes a primitive that its declared object type allows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "primitive.ts"),
        `export const loose = (value: number): {} => value;
export const present = <A>(value: A): NonNullable<A> | undefined => value ?? undefined;
export const letters = (text: string): Iterable<string> => text;
export const sized = (text: string): { readonly length: number } => text;
export const boxed = (flag: boolean): Object => flag;
`,
      );
      const result = runCli(directory, ["primitive.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("passes a value that some type for its type parameter allows", () => {
      const directory = copyFixtures("passing");
      const source = `export const add = <T extends number>(value: T): T => (value + 1) as T;
export const parse = <T>(text: string): T => text as T;
export const read = <T extends { size: 1 | 2 }>(value: T): T["size"] => value.size;
export const map = <T, R>(values: T[], change: (value: T) => R): R[] => values.map(change);
export const refine = <T>(
  text: "a" | "b",
  isKnown: (text: "a" | "b") => text is ("a" | "b") & T,
  other: T,
): T => (isKnown(text) ? text : other);
export const append = <T extends readonly unknown[], E>(values: T, last: E): [...T, E] => [...values, last];
export class Later {
  then(settle: (value: 1) => void) {
    settle(1);
  }
}
export const settle = async <T extends Later>(value: T): Promise<T> => value;
`;
      writeFileSync(join(directory, "generic.ts"), source);
      expect(getReturned(directory, "generic.ts", "add(3)")).toBe("4");
      const result = runCli(directory, ["generic.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("tla-ts calls refine with");
      expect(result.stdout).toContain("tla-ts calls settle with");
      expect(result.stdout).not.toContain("outside its declared return type");
    });

    it("passes a value that a mapped type over a type parameter allows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "mapped.ts"),
        `${MAPPED_TYPES}export const partial = <T>(value: T): Partial<T> => value;
export const readonly = <T>(value: T): Readonly<T> => value;
export const required = <T>(value: T): Required<T> => value as Required<T>;
export const same = <T>(value: T): Same<T> => value;
export const inline = <T>(value: T): { [K in keyof T]?: T[K] } => value;
export const both = <T>(value: T): Readonly<Partial<T>> => value;
export const getters = <T>(value: T): Getters<T> => value as Getters<T>;
export const picked = <T>(value: T): Pick<T, keyof T> => value;
export const omitted = <T>(value: T): Omit<T, "a"> => ({ ...value });
export const inObject = <T>(value: T): { inner: Partial<T> } => ({ inner: value });
export const inArray = <T>(value: T): Partial<T>[] => [value];
export const inPromise = async <T>(value: T): Promise<Partial<T>> => value;
export const pair = <T>(value: T): Partial<[T, 1]> => [value];
export const record = <T>(value: T): Record<"a", T> => ({ a: value });
export const point = <T extends Point>(value: T): Readonly<T> => value;
export const noPoint = <T extends Point>(value: T): Partial<T> => ({});
export const pointGetters = <T extends { x: 1 | 2 }>(value: T) => ({ getx: value.x }) as unknown as Getters<T>;
export const list = <T extends ("p" | "q")[]>(value: T): Partial<T> => value;
export const texts = <T extends (1 | 2)[]>(value: T): Texts<T> => value.map(String) as Texts<T>;
export const tuple = <T extends [1 | 2, "z"]>(value: T): Readonly<T> => value;
export const word = <T extends "p" | "q">(value: T): Partial<T> => value;
export const refine = <T>(
  text: "a" | "b",
  isKnown: (text: "a" | "b") => text is ("a" | "b") & Partial<T>,
  other: T,
): Partial<T> => (isKnown(text) ? text : other);
export const choose = <T>(
  text: "a" | "b",
  isKnown: (text: "a" | "b") => text is ("a" | "b") & T,
  other: T,
): T => (isKnown(text) ? text : other);
`,
      );
      expect(getReturned(directory, "mapped.ts", "partial(0)")).toBe("0");
      expect(getReturned(directory, "mapped.ts", "texts([1, 2])")).toBe('["1","2"]');
      const result = runCli(directory, ["-checkTypes", "mapped.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("tla-ts calls refine with");
      expect(result.stdout).toContain("tla-ts calls choose with");
      expect(result.stdout).not.toContain("calls no ");
      expect(result.stdout).not.toContain("outside its declared return type");
    });

    it("notes a value that no mapped type over a type parameter allows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "mapped.ts"),
        `${MAPPED_TYPES}export const partial = <T>(value: T): Partial<T> => "a" as never;
export const both = <T>(value: T): Readonly<Partial<T>> => ({}) as never;
export const inArray = <T>(value: T): Partial<T>[] => ["a" as never];
export const inPromise = async <T>(value: T): Promise<Partial<T>> => "a" as never;
export const record = <T>(value: T): Record<"a", T> => ({}) as never;
export const mistyped = <T extends Point>(value: T): Partial<T> => ({ x: 3 }) as never;
export const lacking = <T extends Point>(value: T): Readonly<T> => ({ x: 1 }) as never;
export const same = <T extends Point>(value: T): Same<T> => 1 as never;
export const required = <T extends { x?: 1 }>(value: T): Required<T> => value as Required<T>;
export const getters = <T extends { x: 1 | 2 }>(value: T): Getters<T> => ({ getx: 3 }) as never;
export const omitted = <T extends Point>(value: T): Omit<T, "x"> => ({}) as never;
export const picked = <T extends Point>(value: T): Pick<T, "x"> => ({ y: "a" }) as never;
export const list = <T extends ("p" | "q")[]>(value: T): Partial<T> => ["r"] as never;
export const texts = <T extends (1 | 2)[]>(value: T): Texts<T> => value as never;
export const word = <T extends "p" | "q">(value: T): Partial<T> => "r" as never;
export const plain = (value: 1): Required<Point> => ({ x: value }) as never;
`,
      );
      expect(getReturned(directory, "mapped.ts", "lacking({ x: 1, y: 'a' })")).toBe('{"x":1}');
      const result = runCli(directory, ["mapped.ts"]);
      expect(result.status).toBe(0);
      expect(
        result.stdout.split("\n").filter((line) => line.includes("outside its declared")),
      ).toEqual([
        '"partial returns \\"a\\", outside its declared return type Partial<T> for T = number"',
        '"both returns an object, outside its declared return type Readonly<Partial<T>> for T = number"',
        '"inArray returns an array whose [0] is \\"a\\", outside its declared return type Partial<T>[] for T = number"',
        '"inPromise resolves to \\"a\\", outside its declared return type Promise<Partial<T>> for T = number"',
        '"record returns an object whose a is undefined, outside its declared return type Record<\\"a\\", T> for T = number"',
        '"mistyped returns an object whose x is 3, outside its declared return type Partial<T> for T = Point"',
        '"lacking returns an object whose y is undefined, outside its declared return type Readonly<T> for T = Point"',
        '"same returns 1, outside its declared return type Same<T> for T = Point"',
        '"required returns an object whose x is undefined, outside its declared return type Required<T> for T = { x?: 1 | undefined; }"',
        '"getters returns an object whose getx is 3, outside its declared return type Getters<T> for T = { x: 1 | 2; }"',
        '"omitted returns an object whose y is undefined, outside its declared return type Omit<T, \\"x\\"> for T = Point"',
        '"picked returns an object whose x is undefined, outside its declared return type Pick<T, \\"x\\"> for T = Point"',
        '"list returns an array whose [0] is \\"r\\", outside its declared return type Partial<T> for T = (\\"p\\" | \\"q\\")[]"',
        '"texts returns an array whose [0] is 1, outside its declared return type Texts<T> for T = (1 | 2)[]"',
        '"word returns \\"r\\", outside its declared return type Partial<T> for T = \\"p\\" | \\"q\\""',
        '"plain returns an object whose y is undefined, outside its declared return type Required<Point>"',
      ]);
    });

    it("passes a value that a type predicate refines", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "maybe.ts"),
        `export class None {
  readonly tag = "none";
}
export class Some<A> {
  readonly tag = "some";
  readonly value: A;
  constructor(value: A) {
    this.value = value;
  }
}
export type Maybe<A> = None | Some<A>;
export const refine = <A, B extends A>(self: A, refinement: (a: A) => a is B): Maybe<B> =>
  refinement(self) ? new Some(self) : new None();
export const flatten = <A>(self: Maybe<Maybe<A>>): Maybe<A> => (self instanceof Some ? self.value : self);
`,
      );
      const result = runCli(directory, ["maybe.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("type predicates as the type tests they declare");
    });

    it("keeps a missing property out of what a type predicate declares", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "named.ts"),
        `export interface Named {
  readonly name: string;
}
export const describe = (
  value: 1 | 2,
  isNamed: (value: 1 | 2) => value is (1 | 2) & Named,
): "anonymous" => (isNamed(value) ? "named" : "anonymous") as "anonymous";
`,
      );
      const result = runCli(directory, ["named.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("type predicates as the type tests they declare");
      expect(result.stdout).not.toContain("outside its declared return type");
    });

    it("checks a type that two return types reach through different recursive paths", () => {
      const directory = copyFixtures("passing");
      const source = `export interface Left {
  readonly right: Right;
}
export interface Right {
  readonly left: Left;
  readonly size: number;
}
export const left = (size: 1 | 2): Left => ({ right: { left: { right: size }, size } }) as unknown as Left;
export const right = (size: 1 | 2): Right => ({ left: size, size }) as unknown as Right;
`;
      writeFileSync(join(directory, "pair.ts"), source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { left, right } from "./pair.ts"; console.log(typeof left(1).right.left, typeof right(1).left);',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe("object number");
      const result = runCli(directory, ["pair.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        '"right returns an object whose left is 1, outside its declared return type Right"',
      );
      expect(result.stdout).not.toContain("left returns");
    });

    it("checks a type predicate next to a state variable named TypeTerm", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "named.ts"),
        `export interface Named {
  readonly name: string;
}
export const describe = (
  value: 1 | 2,
  isNamed: (value: 1 | 2) => value is (1 | 2) & Named,
): "anonymous" => (isNamed(value) ? "named" : "anonymous") as "anonymous";
let TypeTerm = 0;
export const bump = (): Named => {
  if (TypeTerm > 0) throw new RangeError("count " + TypeTerm);
  TypeTerm += 1;
  return { name: "x" };
};
`,
      );
      const result = runCli(directory, ["named.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("type predicates as the type tests they declare");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });
  });

  describe("checks what an async function's promise settles to, as a call's outcome", () => {
    const getSettled = (directory: string, file: string, call: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import * as module from "./${file}"; module.${call}.then((value) => console.log(JSON.stringify(value) ?? "undefined"), (error) => console.log(String(error)));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it.each([
      [
        "initials.ts",
        'export async function initials(name: string): Promise<string> {\n  return name.split(" ").map((part) => part[0].toUpperCase()).join("");\n}\n',
        'initials("")',
        "TypeError: Cannot read properties of undefined (reading 'toUpperCase')",
        10,
        '"initials rejects: TypeError: Cannot read properties of undefined (reading \'toUpperCase\')"\n[function |-> "initials", arguments |-> <<"">>, at |-> "initials.ts:1"]',
      ],
      [
        "first.ts",
        "export const first = async (xs: string[]): Promise<string> => xs[0];\n",
        "first([])",
        "undefined",
        0,
        '"first resolves to undefined, outside its declared return type Promise<string>"',
      ],
      [
        "shout.ts",
        "export const shout = async (load: (id: 1 | 2) => Promise<string | undefined>): Promise<string> => {\n  const name = await load(1);\n  return name.toUpperCase();\n};\n",
        "shout(async () => undefined)",
        "TypeError: Cannot read properties of undefined (reading 'toUpperCase')",
        10,
        '"shout rejects: TypeError: Cannot read properties of undefined (reading \'toUpperCase\')"\n[ function |-> "shout",\n  arguments |-> <<[promised |-> [callback |-> <<Undefined, Undefined>>]]>>,\n  at |-> "shout.ts:1" ]',
      ],
      [
        "settle.ts",
        "export const settle = async <T>(load: () => Promise<T | undefined>): Promise<string> => String((await load()).valueOf());\n",
        "settle(async () => undefined)",
        "TypeError: Cannot read properties of undefined (reading 'valueOf')",
        10,
        '"settle rejects: TypeError: Cannot read properties of undefined (reading \'valueOf\')"\n[ function |-> "settle",\n  arguments |-> <<[promised |-> [callback |-> (Undefined :> Undefined)]]>>,\n  at |-> "settle.ts:1" ]',
      ],
      [
        "wrap.ts",
        "export const wrap = async <T>(value: T): Promise<T> => String(value) as T;\n",
        "wrap(0)",
        '"0"',
        0,
        '"wrap resolves to \\"0\\", outside its declared return type Promise<T> for T = number"',
      ],
    ])("agrees with Node on %s", (file, source, call, settled, status, shown) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), source);
      expect(getSettled(directory, file, call)).toBe(settled);
      const result = runCli(directory, [file]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(shown);
    });

    it("passes an async function whose promise settles as its type says, or stays pending", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "kept.ts"),
        `export async function double(xs: (0 | 1)[]): Promise<number> {
  const parts = await Promise.all(xs.map(async (x) => x * 2));
  return parts.reduce((sum, part) => sum + part, 0);
}
export async function stalled(): Promise<string> {
  await new Promise(() => {});
  return "done";
}
export async function refuse(flag: boolean): Promise<void> {
  if (flag) throw new Error("refused");
}
`,
      );
      const result = runCli(directory, ["kept.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('"refuse rejects (not a violation): refused"\n');
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });
  });

  describe("checks each public method of an exported class as a step of one instance", () => {
    const getModel = (undo: string) =>
      `export class History {
  private entries: string[] = [];
  private index = 0;
  push(entry: "a" | "b"): void {
    if (this.entries.length === 2) this.entries.shift();
    this.entries.push(entry);
    this.index = this.entries.length - 1;
  }
  undo(): void {
    if (${undo}) this.index -= 1;
  }
  current(): string {
    return this.entries.length === 0 ? "" : this.entries[this.index].toUpperCase();
  }
}
`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { History } from "./history.ts"; const history = new History(); history.push("a"); history.undo(); history.current();',
        ],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node where a method throws a TypeError after other calls", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "history.ts"), getModel("this.index >= 0"));
      const fault = "TypeError: Cannot read properties of undefined (reading 'toUpperCase')";
      expect(runInNode(directory).stderr).toContain(fault);
      const result = runCli(directory, ["history.ts"]);
      expect(result.status).toBe(14);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
      expect(result.stdout).toContain("State 3: <History_undo line ");
      expect(result.stdout).toContain('History$this = [index |-> -1, entries |-> <<"a">>]');
    });

    it("passes a class whose methods keep its instance consistent", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "history.ts"), getModel("this.index > 0"));
      expect(runInNode(directory).status).toBe(0);
      const result = runCli(directory, ["history.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    const getBag = (refused: string) =>
      `export class Bag {
  private items: number[] = [];
  private limit: number;
  constructor(limit: 0 | 1 | 2) {
    if (${refused}) throw new RangeError("limit must be positive");
    this.limit = limit;
  }
  add(item: 1 | 2): void {
    if (this.items.length < this.limit) this.items.push(item);
  }
}
`;

    it("starts a state for each argument list its constructor accepts", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bag.ts"), getBag("limit === 0"));
      const result = runCli(directory, ["bag.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Finished computing initial states: 2 distinct states");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("leaves out an optional parameter of its constructor, and calls no method of a class whose required one it can't list", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "options.ts"),
        `export class Counter {
  private count = 0;
  private limit: number;
  constructor(limit: 1 | 2, options?: {}) {
    this.limit = options === undefined ? limit : limit;
  }
  bump(): void {
    if (this.count < this.limit) this.count += 1;
  }
}
export class Logger {
  private lines = 0;
  constructor(options: {}) {
    this.lines = options === undefined ? 0 : 0;
  }
  log(): void {
    if (this.lines < 1) this.lines += 1;
  }
}
`,
      );
      const result = runCli(directory, ["options.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Counter without options: {} isn't finite: use a union of literals, or records, tuples, and sets of them\ntla-ts calls no Logger.log: tla-ts can't choose every value of the parameter options of new Logger: {} isn't finite: use a union of literals, or records, tuples, and sets of them\n",
      );
      expect(result.stdout).toContain("5 distinct states found");
    });

    it("calls no method of a class whose constructor takes a value that only the loaded module builds", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "issues.ts"),
        `export class Issue {
  readonly code: number;
  private constructor(code: number) {
    this.code = code;
  }
  static of(code: number): Issue {
    return new Issue(code);
  }
}
export class Report {
  private issue: Issue;
  constructor(issue: Issue) {
    this.issue = issue;
  }
  getCode(): number {
    return this.issue.code;
  }
}
export class Draft {
  private count = 0;
  constructor(issue?: Issue) {
    this.count = issue === undefined ? 0 : 1;
  }
  bump(): void {
    if (this.count < 2) this.count += 1;
  }
}
`,
      );
      const result = runCli(directory, ["issues.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Draft without issue: only the loaded module can build Issue := new Issue(code), Issue.of(code)\ntla-ts calls no Report.getCode: tla-ts can't choose every value of the parameter issue of new Report: only the loaded module can build Issue := new Issue(code), Issue.of(code)\n",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("calls no method of a class whose constructor has too many argument lists", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "failures.ts"),
        `export class Failure {
  private count = 0;
  constructor(first: unknown, second: unknown, third: unknown, fourth: unknown, fifth: unknown) {
    this.count = [first, second, third, fourth, fifth].length;
  }
  size(): number {
    return this.count;
  }
}
export const getSize = (): number => 1;
`,
      );
      const result = runCli(directory, ["failures.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        'tla-ts calls no Failure.size: the parameters of new Failure make 16,807 argument lists with unknown := undefined, null, 0, "", true, {}, [], more than the 10,000 it calls with values in place of a type\n',
      );
      expect(result.stdout).toContain(
        "tla-ts checks 1 of the 2 functions that failures.ts exports",
      );
    });

    it("calls no method of a class whose constructor takes a callback, which only the loaded module builds", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "relays.ts"),
        `export class Relay {
  private count = 0;
  private run: (event: 0 | 1) => boolean;
  constructor(run: (event: 0 | 1) => boolean) {
    this.run = run;
  }
  send(): void {
    if (this.run(0) && this.count < 1) this.count += 1;
  }
}
export class Timer {
  private ticks = 0;
  private onTick: ((tick: 0 | 1) => boolean) | undefined;
  constructor(onTick?: (tick: 0 | 1) => boolean) {
    this.onTick = onTick;
  }
  tick(): void {
    if (this.ticks < 1) this.ticks += 1;
    this.onTick?.(1);
  }
}
`,
      );
      const result = runCli(directory, ["relays.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Timer without onTick: only the loaded module can build callbacks as tables of their first argument\ntla-ts calls no Relay.send: tla-ts can't choose every value of the parameter run of new Relay: only the loaded module can build callbacks as tables of their first argument\n",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    describe.each([
      [
        "an AbortSignal option",
        `/// <reference lib="dom" />
export class Task {
  readonly state: string;
  constructor(options: { readonly signal?: AbortSignal | undefined }) {
    this.state = options.signal?.aborted === true ? "aborted" : "live";
  }
  getState() {
    return this.state;
  }
}
export const isAborted = (signal: AbortSignal) => {
  if (signal.aborted && WRONG) throw new Error("aborted");
  return signal.aborted;
};
`,
        'for (const value of [AbortSignal.any([]), AbortSignal.abort("aborted")]) {\n  new model.Task({ signal: value }).getState();\n  model.isAborted(value);\n}',
        'AbortSignal := AbortSignal.any([]), AbortSignal.abort("aborted")',
        "isAborted",
        "aborted",
      ],
      [
        "a Date option in a file with a default export",
        `export default class Task {
  readonly state: string;
  constructor(options: { readonly at?: Date | undefined }) {
    this.state = options.at === undefined ? "none" : "set";
  }
  getState() {
    return this.state;
  }
}
export const isValid = (at: Date) => {
  if (Number.isNaN(at.getTime()) && WRONG) throw new Error("invalid");
  return !Number.isNaN(at.getTime());
};
`,
        'for (const value of [new Date("Invalid Date"), new Date(0)]) {\n  new model.default({ at: value }).getState();\n  model.isValid(value);\n}',
        'Date := new Date("Invalid Date"), new Date("-271821-04-20T00:00:00.000Z")',
        "isValid",
        "invalid",
      ],
    ])(
      "stops before it builds %s for a constructor in an ES module",
      (_label, source, calls, built, name, message) => {
        const getRun = (isWrong: boolean) => {
          const directory = copyFixtures("passing");
          writeFileSync(join(directory, "model.ts"), source.replace("WRONG", String(isWrong)));
          const node = spawnSync(
            process.execPath,
            ["--input-type=module", "-e", `const model = await import("./model.ts");\n${calls}\n`],
            { cwd: directory, encoding: "utf8" },
          );
          return {
            node,
            cli: runCli(directory, ["-noGenerateSpecTE", "-strictThrows", "model.ts"]),
          };
        };

        it("calls no method of the class and checks the module's other function", () => {
          const result = getRun(false);
          expect([result.node.status, result.node.stderr]).toEqual([0, ""]);
          expect([result.cli.status, result.cli.stderr]).toEqual([0, ""]);
          expect(result.cli.stdout).toContain(
            `tla-ts calls no Task.getState: tla-ts can't choose every value of the parameter options of new Task: only the loaded module can build ${built}`,
          );
          expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
        });

        it("fails where the other function throws, as Node does", () => {
          const result = getRun(true);
          expect(result.node.status).toBe(1);
          expect(result.node.stderr).toContain(`Error: ${message}`);
          expect(result.cli.status).toBe(10);
          expect(result.cli.stdout).toContain(`"${name} throws: ${message}"\n`);
          expect(result.cli.stdout).toContain(`the second argument was:\n"${message}"\n`);
        });
      },
    );

    describe("starts a check again on the full engine", () => {
      const HOLES = `let count = 0;
const list: number[] = [1];
export const spread = (): void => {
  if (count < 3) count += 1;
  else if (list.length < 5) list[list.length + 1] = 1;
};
export const isShort = (): boolean => list.length < 5;
`;
      const GROWS = `export class Log {
  readonly #lines: string[] = [];
  add(line: "a"): void {
    this.#lines.push(line);
  }
}
`;
      const CLASSES = `${GROWS}export class Cart {
  private items: string[] = [];
  add(item: string): void {
    if (item === "") throw new Error("empty");
    this.items.push(item);
  }
}
export const keep = <Item>(item: Item): Item => item;
`;
      const LEAPING_CLOCK =
        "data:text/javascript,let now = Date.now(); Date.now = () => (now += 5000);";
      const writeModels = () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "holes.ts"), HOLES);
        writeFileSync(join(directory, "log.ts"), GROWS);
        writeFileSync(join(directory, "classes.ts"), CLASSES);
        return directory;
      };
      const runLeaping = (file: string) =>
        spawnSync(process.execPath, ["--import", LEAPING_CLOCK, DIST_CLI, file], {
          cwd: writeModels(),
          encoding: "utf8",
        });
      const getOutline = (stdout: string) =>
        stdout.match(/^(?:Checking|TLC2 Version|tla-ts stopped|Error: Invariant) \S+/gm);

      it.each([[[]], [["-shared"]]])("where it checks several files with %j", (flags: string[]) => {
        const result = runCli(writeModels(), [...flags, "log.ts", "holes.ts"]);
        expect([result.status, result.stderr]).toEqual([75, ""]);
        expect(getOutline(result.stdout)).toEqual([
          "Checking log.ts",
          "tla-ts stopped the",
          `TLC2 Version ${version}`,
          "Checking holes.ts",
          `TLC2 Version ${version}`,
          "Error: Invariant isShort",
        ]);
      });

      it("where it has printed its progress", () => {
        const result = runLeaping("holes.ts");
        expect([result.status, result.stderr]).toEqual([12, ""]);
        expect(result.stdout).toMatch(/^Progress\(/m);
        expect(result.stdout).toContain(
          "tla-ts starts this check again on its full engine: the fast one can't run this program to its end\n",
        );
        expect(result.stdout).not.toContain("lowered state");
        expect(getOutline(result.stdout)).toEqual([
          `TLC2 Version ${version}`,
          "Error: Invariant isShort",
        ]);
      });

      it("prints its version once where a class reaches its limit after its progress", () => {
        const result = runLeaping("log.ts");
        expect([result.status, result.stderr]).toEqual([75, ""]);
        expect(result.stdout).toMatch(/^Progress\(/m);
        expect(getOutline(result.stdout)).toEqual([
          `TLC2 Version ${version}`,
          "tla-ts stopped the",
        ]);
      });

      it("prints each note once where two classes reach their limits after its progress", () => {
        const result = runLeaping("classes.ts");
        expect([result.status, result.stderr]).toEqual([75, ""]);
        expect(result.stdout.match(/^Progress\(/gm)?.length).toBeGreaterThan(1);
        expect(result.stdout.match(/^tla-ts (?:calls|stopped) .*?(?= :=| at )/gm)).toEqual([
          "tla-ts calls keep with Item",
          "tla-ts stopped the check of Log",
          "tla-ts stopped a check with Cart",
        ]);
      });
    });

    describe("stops a class at the limit of its states", () => {
      const HALF = `export const half = (value: 1 | 2): number => {
  if (WRONG) return (undefined as unknown as { odd: number }).odd;
  return value / 2;
};
`;
      const COUNTER = `export class Counter {
  private count = 0;
  increment(): void {
    this.count += 1;
  }
  reset(): void {
    this.count = 0;
  }
}
`;
      const LOG = `export class Log {
  readonly #lines: string[] = [];
  add(line: "a"): this {
    this.#lines.push(line);
    return this;
  }
  getLength(): number {
    return this.#lines.length;
  }
}
`;
      const check = (source: string, options: string[] = []) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "model.ts"), source);
        return runCli(directory, [...options, "model.ts"]);
      };
      const cases: [string, string, string][] = [
        [
          "counts",
          COUNTER,
          "states: Counter.increment makes count larger at each call, so its states never end. It called Counter.reset on every new instance but not in every later state, and Counter.increment in only some states, so it may have missed a fault",
        ],
        [
          "pushes",
          LOG,
          "states: Log.add makes #lines longer at each call, so its states never end. It called Log.getLength on every new instance but not in every later state, and Log.add in only some states, so it may have missed a fault",
        ],
        [
          "pushes a value of its type parameter",
          `export class Queue<T> {
  private items: T[] = [];
  enqueue(item: T): void {
    this.items.push(item);
  }
  dequeue(): T | undefined {
    return this.items.shift();
  }
}
`,
          "states: Queue.enqueue makes items longer at each call, so its states never end. It called Queue.dequeue on every new instance but not in every later state, and Queue.enqueue in only some states, so it may have missed a fault",
        ],
      ];

      it.each(cases)("says so where it %s, and checks the other export", (_verb, source, note) => {
        const result = check(`${source}${HALF.replace("WRONG", "false")}`);
        expect([result.status, result.stderr]).toEqual([75, ""]);
        expect(result.stdout).toMatch(/^tla-ts stopped the check of \w+ at 1,\d{3} states: /m);
        expect(result.stdout).toContain(`${note}\n`);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
        expect(result.stdout).toContain(
          "tla-ts checks 1 of the 3 functions that model.ts exports: the lines above say which 2 it called only in the first states of their class\n",
        );
        expect(result.stdout.match(/^TLC2 Version /gm)).toHaveLength(1);
      });

      it("fails where the other export throws", () => {
        const result = check(`${COUNTER}${HALF.replace("WRONG", "value === 1")}`);
        expect(result.status).toBe(10);
        expect(result.stdout).toContain(
          "half throws: TypeError: Cannot read properties of undefined (reading 'odd')",
        );
      });

      it("stops the class where a top-level process.exit leaves out some initial states", () => {
        const result = check(
          `let start!: 0 | 1 | 2;\nif (start === 2) process.exit();\n${COUNTER}${HALF.replace("WRONG", "false")}`,
        );
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(" states: Counter.increment makes count larger");
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
      });

      it("doesn't pass a class whose fault needs more states than the limit", () => {
        const result = check(`export class Counter {
  private count = 0;
  private names: { [count: number]: string } = {};
  increment(): void {
    this.count += 1;
  }
  getLength(): number {
    return this.count === 5000 ? this.names[this.count].length : 0;
  }
}
${HALF.replace("WRONG", "false")}`);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          "It called Counter.getLength on every new instance but not in every later state, and Counter.increment in only some states, so it may have missed a fault\n",
        );
      });

      it("notes both the class and a factory that the file exports, and doesn't pass", () => {
        const result = check(
          `${COUNTER}export const createCell = () => {\n  let value = 0;\n  return { read: () => value };\n};\n`,
        );
        expect([result.status, result.stderr]).toEqual([75, ""]);
        expect(
          result.stdout.match(
            /tla-ts calls createCell, but not the methods of what it returns: read$/gm,
          ),
        ).toHaveLength(1);
        expect(
          result.stdout.match(
            /tla-ts stopped the check of Counter at 1,\d{3} states: Counter\.increment makes count larger/g,
          ),
        ).toHaveLength(1);
      });

      it("prints no factory note for a function that returns the class", () => {
        const result = check(`${COUNTER}export const createCounter = () => new Counter();\n`);
        expect(result.status).toBe(75);
        expect(result.stdout).toMatch(
          /tla-ts stopped the check of Counter at 1,\d{3} states: Counter\.increment makes count larger/,
        );
        expect(result.stdout).not.toContain("but not the methods");
      });

      it("exits with an error where the module exports nothing else", () => {
        const result = check(COUNTER);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          "tla-ts can't check any export of model.ts in every state, for the reasons above\n",
        );
      });

      it("finds a fault that a few calls reach", () => {
        const result = check(`export class Counter {
  private count = 0;
  private names = ["a", "b", "c"];
  increment(): void {
    this.count += 1;
  }
  getName(): string {
    return this.names[this.count].toUpperCase();
  }
}
`);
        expect(result.status).toBe(14);
        expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
        expect(result.stdout).toContain("State 4: <Counter_increment line ");
      });

      it.each([
        ["returns a value", "number", "return this.names[this.start + step].length;"],
        ["returns nothing", "void", "this.last = this.names[this.start + step].length;"],
      ])("tries each first call of a method that %s, past the limit", (_title, returned, body) => {
        const digits = Array.from({ length: 16 }, (_value, index) => index).join(" | ");
        const result = check(`export class Reader {
  private steps: number[] = [];
  private last = 0;
  private names = ["a", "b", "c", "d", "e", "f", "g"];
  private start: number;
  constructor(start: 0 | 1 | 2 | 3 | 4 | 5) {
    this.start = start;
  }
  add(high: ${digits}, low: ${digits}): this {
    this.steps.push(high, low);
    return this;
  }
  read(step: 0 | 1 | 2): ${returned} {
    ${body}
  }
}
`);
        expect(result.status).toBe(14);
        expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
        expect(result.stdout).toContain("start |-> 5");
      });

      it("shows the calls that lead to a fault found past the limit", () => {
        const digits = Array.from({ length: 32 }, (_value, index) => index).join(" | ");
        const result = check(`export class Reader {
  private steps: number[] = [];
  private names = ["a"];
  read(): number {
    return this.names[this.steps.length].length;
  }
  add(high: ${digits}, low: ${digits}): this {
    this.steps.push(high, low);
    return this;
  }
}
`);
        expect(result.status).toBe(14);
        expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
        expect(result.stdout).toContain("State 2: <Reader_add(0,0) line");
        expect(result.stdout).toContain(
          ' of module ProgramCode>\nReader$this = [names |-> <<"a">>, steps |-> <<0, 0>>]\n',
        );
      });

      it("names the call that the search made where another call leads to the same state", () => {
        const digits = Array.from({ length: 32 }, (_value, index) => index).join(" | ");
        const result = check(`export class Reader {
  private steps: number[] = [];
  mark(): void {
    this.steps.push(40, 40);
  }
  add(high: ${digits}, low: ${digits}): void {
    this.steps.push(high, low);
  }
  put(): void {
    this.steps = [40, 40];
  }
  read(): number {
    if (this.steps[0] === 40) return (undefined as unknown as { size: number }).size;
    return this.steps.length;
  }
}
`);
        expect(result.status).toBe(14);
        expect(/^State 2: <\w+/m.exec(result.stdout)?.[0]).toBe("State 2: <Reader_mark");
      });

      it("shows each call that leads to a broken invariant past the limit", () => {
        const digits = Array.from({ length: 32 }, (_value, index) => index).join(" | ");
        const result = check(`let total = 0;
export class Reader {
  private steps: number[] = [];
  add(high: ${digits}, low: ${digits}): void {
    this.steps.push(high, low);
  }
  sum(): void {
    total = this.steps.length;
  }
}
export const isSmall = (): boolean => total < 2;
`);
        expect(result.status).toBe(12);
        expect(result.stdout.match(/^State [23]: <[^ >]+/gm)).toEqual([
          "State 2: <Reader_add(0,0)",
          "State 3: <Reader_sum",
        ]);
      });

      it("stops at the same state with one worker and with four", () => {
        const source = `export class Grid {
  private across = 0;
  private up = 0;
  move(step: 1 | 2): void {
    this.across += 1;
  }
  climb(): void {
    this.up += 1;
  }
}
${HALF.replace("WRONG", "false")}`;
        const getNote = (workers: string) =>
          /^tla-ts stopped .*$/m.exec(check(source, ["-workers", workers]).stdout)?.[0];
        expect(getNote("1")).toMatch(
          /the check of Grid at 1,\d{3} states: Grid\.move makes across larger at each call, so its states never end\. It called Grid\.move, Grid\.climb in only some states, so it may have missed a fault$/,
        );
        expect(getNote("4")).toBe(getNote("1"));
      });

      it.each([
        ["a cap inside the method", "if (this.count < 3) this.count += 1;", "", 4],
        ["a step back in the same call", "this.count += 1; this.count -= 1;", "", 1],
        [
          "a cap on the module's state",
          "if (total < 3) total += 1; this.count = total;",
          "let total = 0;\n",
          4,
        ],
      ])("checks every state where %s ends them", (_title, body, module, distinct) => {
        const result = check(
          `${module}export class Counter {\n  private count = 0;\n  increment(): void {\n    ${body}\n  }\n}\n`,
        );
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(`, ${distinct} distinct state`);
        expect(result.stdout).not.toContain("tla-ts stopped");
      });

      const getGrid = (size: number, bound = "") => `export class Grid {
  private across = 0;
  private up = 0;
  move(): void {
    if (this.across < ${size}) this.across += 1;
  }
  climb(): void {
    if (this.up < ${size}) this.up += 1;
  }${bound}
}
`;

      it("checks every state of a class that stays under the limit", () => {
        const result = check(getGrid(15));
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(", 256 distinct states found, 0 states left on queue.");
        expect(result.stdout).not.toContain("tla-ts stopped");
      });

      it("exits with an error where a class ends past the limit, as it can't tell that it ends", () => {
        const result = check(getGrid(35));
        expect(result.status).toBe(75);
        expect(result.stdout).toMatch(
          /^tla-ts stopped a check with Grid at 1,\d{3} states, and there may be more\. It called Grid\.move, Grid\.climb on every new instance but not in every later state, so it may have missed a fault$/m,
        );
        expect(result.stdout).toContain(
          "To choose the states that tla-ts checks instead, write TLA.constraint((instance: Grid) => …) that returns true in them and false in the others\n",
        );
      });

      it("counts the states of a class whose writers all return a value", () => {
        const result = check(`export class Grid {
  private across = 0;
  private up = 0;
  move(): this {
    if (this.across < 35) this.across += 1;
    return this;
  }
  climb(): this {
    if (this.up < 35) this.up += 1;
    return this;
  }
}
`);
        expect(result.stdout).not.toContain("1296 distinct states found");
        expect(result.stdout).toMatch(/^tla-ts stopped a check with Grid at 1,\d{3} states, /m);
        expect(result.status).toBe(75);
      });

      it("counts no states against a class whose methods write nothing", () => {
        const source = `let across = 0;
let up = 0;
export const move = () => {
  if (across < 35) across += 1;
};
export const climb = () => {
  if (up < 35) up += 1;
};
export class Reader {
  isPositive(value: number): boolean {
    return value > 0;
  }
  getZero(): number {
    return 0;
  }
}
`;
        const read = check(source);
        expect(read.status).toBe(0);
        expect(read.stdout).toContain(", 1296 distinct states found, 0 states left on queue.");
        expect(read.stdout).not.toContain("tla-ts stopped");
        const grown = check(`${source}${CART}`);
        expect(grown.status).toBe(75);
        expect(grown.stdout).toMatch(
          /^tla-ts stopped a check with Cart at 1,\d{3} states, and there may be more\. It called Cart\.add, Cart\.getTotal on every new instance/m,
        );
        expect(grown.stdout).not.toContain("a check with Reader");
        expect(grown.stdout).toContain(", 1296 distinct states found, 0 states left on queue.");
      });

      it("checks every state that the class's own constraint allows, past the limit", () => {
        const result = check(
          `import { TLA } from "tla";
${getGrid(35, "\n  isInBounds(): boolean {\n    return this.across <= 35;\n  }")}TLA.constraint((grid: Grid) => grid.isInBounds());
`,
        );
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(", 1296 distinct states found, 0 states left on queue.");
        expect(result.stdout).not.toContain("tla-ts stopped");
      });

      const DIGITS = Array.from({ length: 32 }, (_value, index) => index).join(" | ");
      const CART = `export class Cart {
  private items: string[] = [];
  add(item: string): void {
    if (item === "") throw new Error("empty");
    this.items.push(item);
  }
  getTotal(): number {
    return this.items.length;
  }
}
`;

      it.each([
        ["a cart that checks its input", CART, "Cart.add, Cart.getTotal"],
        [
          "an emitter over a Map",
          `export class Emitter {
  private listeners = new Map<string, Array<(value: number) => void>>();
  on(name: string, listener: (value: number) => void): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  emit(name: string, value: number): void {
    for (const listener of this.listeners.get(name) ?? []) listener(value);
  }
}
`,
          "Emitter.on, Emitter.emit",
        ],
      ])("stops %s, whose growth it can't prove", (_title, source, methods) => {
        const result = check(source);
        expect([result.status, result.stderr]).toEqual([75, ""]);
        expect(result.stdout).toMatch(
          /^tla-ts stopped a check with \w+ at [\d,]+ states, and there may be more\. /m,
        );
        expect(
          result.stdout.match(/^(Model checking completed|tla-ts can't check any export)/gm),
        ).toHaveLength(1);
        expect(result.stdout).toContain(
          `It called ${methods} on every new instance but not in every later state, so it may have missed a fault\n`,
        );
      });

      it("stops such a class at the same state with one worker and with four", () => {
        const getStop = (workers: string) => {
          const result = check(CART, ["-workers", workers]);
          return [result.status, /^tla-ts stopped .*$/m.exec(result.stdout)?.[0]];
        };
        const alone = getStop("1");
        expect(alone[0]).toBe(75);
        expect(getStop("4")).toEqual(alone);
      });

      it("checks a function beside such a class", () => {
        const passing = check(`${CART}${HALF.replace("WRONG", "false")}`);
        expect(passing.status).toBe(75);
        expect(passing.stdout).toContain("Model checking completed. No error has been found.");
        const failing = check(`${CART}${HALF.replace("WRONG", "value === 1")}`);
        expect(failing.status).toBe(10);
        expect(failing.stdout).toContain("half throws: TypeError: Cannot read properties");
      });

      it("finds a fault after five calls of a method whose growth it can't prove", () => {
        const result = check(`export class Counter {
  private count = 0;
  private names: string[] = [];
  increment(): void {
    if (this.count === 5) this.names[this.count].trim();
    this.count += 1;
  }
}
`);
        expect(result.status).toBe(14);
        expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
        expect(result.stdout).toContain("State 6: <Counter_increment line ");
      });

      it.each([
        [
          "the class may grow",
          10,
          `export class Cart {
  private items: string[] = [];
  private names: string[] = [];
  add(item: string): void {
    if (item === "") throw new Error("empty");
    this.items.push(item);
  }
  getLast(): number {
    return this.items.length === 9 ? this.names[7].length : this.items.length;
  }
}
`,
        ],
        [
          "the class provably grows",
          3,
          `export class Reader {
  private steps: number[] = [];
  private names: string[] = [];
  add(step: ${DIGITS}): void {
    this.steps.push(step);
  }
  read(): number {
    return this.steps.length === 2 ? this.names[7].length : this.steps.length;
  }
}
`,
        ],
      ])(
        "finds a fault in a state it found before the limit, where %s",
        (_title, depth, source) => {
          const results = ["1", "4"].map((workers) => check(source, ["-workers", workers]));
          expect(results.map((result) => result.status)).toEqual([14, 14]);
          for (const result of results) {
            expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
            expect(result.stdout).toContain(`State ${depth}: <`);
            expect(result.stdout).not.toContain(`State ${depth + 1}: <`);
          }
        },
      );

      it("names each class it leaves out, first those that it proves to grow", () => {
        const result = check(`${CART}${COUNTER}export class Toggle {
  private isOn = false;
  flip(): void {
    this.isOn = !this.isOn;
  }
}
`);
        expect(result.status).toBe(75);
        expect(
          Array.from(
            result.stdout.matchAll(/^tla-ts stopped (.*?) at [\d,]+ states/gm),
            (match) => match[1],
          ),
        ).toEqual(["the check of Counter", "a check with Cart", "a check with Toggle"]);
      });

      const getAdder = (most: number) => `let total = 0;
export class Adder {
  private items: string[] = [];
  add(item: "a" | "b"): void {
    if (item === "b") return;
    this.items.push(item);
    total = this.items.length;
  }
}
export const isSmall = (): boolean => total < ${most};
`;

      it("finds an invariant that only a class's method breaks", () => {
        const result = check(getAdder(5));
        expect(result.status).toBe(12);
        expect(result.stdout).toContain("Invariant isSmall is violated.");
        expect(result.stdout).toContain("State 6: <Adder_add(");
      });

      it("says where it stopped where an invariant may break later", () => {
        const result = check(getAdder(5000));
        expect(result.status).toBe(75);
        expect(result.stdout).toMatch(/^tla-ts stopped a check with Adder at [\d,]+ states, /m);
      });

      it("says so where an invariant reads what a method changes after the limit", () => {
        const result = check(`let total = 0;
export class Counter {
  private count = 0;
  increment(): void {
    this.count += 1;
  }
  addToTotal(): void {
    total += 1;
  }
}
export const isSmall = () => total < 100;
`);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          " states: Counter.increment makes count larger at each call, so its states never end. It called Counter.addToTotal on every new instance but not in every later state, and Counter.increment in only some states, so it may have missed a fault\n",
        );
      });

      it("stops with an error where a temporal property needs the class's steps", () => {
        const result = check(
          getAdder(5000)
            .replace('    if (item === "b") return;\n', "")
            .replace("(): boolean => total < 5000;", "TLA.eventually((): boolean => total > 3);")
            .replace("let total", 'import { TLA } from "tla";\nlet total'),
        );
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          "tla-ts can't check every state of Adder: the check stopped once it had more than 1,000 states, and there may be more",
        );
        expect(result.stdout).not.toContain("No error has been found");
      });
    });

    it("checks a class whose constructor takes no chosen argument beside a function that takes an instance", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "boxes.ts"),
        `export class Box {
  value: 0 | 1;
  constructor(value: 0 | 1) {
    this.value = value;
  }
}
export const read = (box: Box): number => box.value;
export class Timer {
  private ticks = 0;
  constructor(onTick?: (tick: 0 | 1) => boolean) {}
  tick(): void {
    if (this.ticks < 1) this.ticks += 1;
  }
}
`,
      );
      const result = runCli(directory, ["boxes.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Timer without onTick: only the loaded module can build callbacks as tables of their first argument\ntla-ts calls read with Box := new Box(value)\n",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("declares no instance of a class whose constructor it can't call, so a function that changes nothing still checks", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "failure.ts"),
        `export class Failure {
  readonly cause: {};
  constructor(cause: {}) {
    this.cause = cause;
  }
  describe(): string {
    return "Failure";
  }
}
export const double = (value: 1 | 2): number => value * 2;
`,
      );
      const result = runCli(directory, ["failure.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls no Failure.describe: tla-ts can't choose every value of the parameter cause of new Failure: {} isn't finite: use a union of literals, or records, tuples, and sets of them\n",
      );
      expect(result.stdout).toContain(
        "Finished computing initial states: 0 distinct states generated",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("fails where an async method rejects with a fault after another step, as Node does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "pool.ts"),
        `export class Pool {
  private items: { size: number }[] = [];
  async add(): Promise<void> {
    if (this.items.length < 1) this.items.push({ size: 1 });
  }
  async last(): Promise<number> {
    return this.items.length === 1 ? this.items[1].size : 0;
  }
}
`,
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            'import { Pool } from "./pool.ts"; const pool = new Pool(); await pool.add(); await pool.last();',
          ],
          { cwd: directory, encoding: "utf8" },
        ).stderr,
      ).toContain(fault);
      const result = runCli(directory, ["pool.ts"]);
      expect(result.stdout).not.toContain("tla-ts calls no Pool");
      expect(result.status).toBe(14);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
      expect(result.stdout).toContain("Pool$this = [items |-> <<[size |-> 1]>>]");
    });

    it("fails where its constructor throws a fault for one argument, as Node does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "gauge.ts"),
        `export class Gauge {
  private level: number;
  constructor(scale: 1 | 2) {
    const units: Record<number, { size: number }> = { 1: { size: 10 } };
    this.level = units[scale].size;
  }
  raise(): void {
    if (this.level < 11) this.level += 1;
  }
}
`,
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            'import { Gauge } from "./gauge.ts"; new Gauge(1); new Gauge(2);',
          ],
          { cwd: directory, encoding: "utf8" },
        ).stderr,
      ).toContain(fault);
      const result = runCli(directory, ["gauge.ts"]);
      expect(result.status).toBe(10);
      const lines = result.stdout.split("\n");
      expect(lines.filter((line) => line === `"new Gauge throws: ${fault}"`)).toHaveLength(1);
      expect(
        lines.filter((line) => line === '[function |-> "new Gauge", arguments |-> <<2>>]'),
      ).toHaveLength(1);
      expect(result.stdout).toContain(
        `"new Gauge throws: ${fault}"\n[function |-> "new Gauge", arguments |-> <<2>>]`,
      );
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });

    it("fails with -strictThrows where its constructor throws for any argument", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bag.ts"), getBag("limit === 0"));
      const result = runCli(directory, ["-strictThrows", "bag.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        '"new Bag throws: limit must be positive"\n[function |-> "new Bag", arguments |-> <<0>>]',
      );
    });

    it("fails where every call of its constructor throws", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bag.ts"), getBag("limit >= 0"));
      const result = runCli(directory, ["bag.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't call a method of Bag, as every call of new Bag throws",
      );
    });
  });

  describe("prints a GitHub annotation for each failing export with -github", () => {
    it("points at the export's own file and line, through a re-export", () => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "lib"));
      writeFileSync(
        join(directory, "lib", "first.ts"),
        "\nexport const first = (xs: string[]): number => xs[0].length;\n",
      );
      writeFileSync(
        join(directory, "entry.ts"),
        'export { first } from "./lib/first.ts";\nexport const shout = (text: string) => `${text.toUpperCase()}, now`;\n',
      );
      const result = runCli(directory, ["-github", "entry.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout.split("\n").filter((line) => line.startsWith("::"))).toEqual([
        "::error file=lib/first.ts,line=2,title=tla-ts%3A first::first throws: TypeError: Cannot read properties of undefined (reading 'length')%0AArguments: <<<<>>>>",
      ]);
    });

    it("points at a spec that stops without a failing export", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "broken.ts"), "export const broken = (x: string) => x +;\n");
      const result = runCli(directory, ["-github", "broken.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout.split("\n").filter((line) => line.startsWith("::"))).toEqual([
        `::error file=broken.ts,title=tla-ts::tla-ts stops with exit status ${result.status}. The job log has its output.`,
      ]);
    });

    it("prints none for a spec that passes", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "same.ts"), "export const same = (x: string): string => x;\n");
      const result = runCli(directory, ["-github", "same.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain("::error");
    });
  });

  describe("checks a module without state whose function changes only its argument, without a deadlock", () => {
    const getModel = (length: number) =>
      `export const push = (items: number[], item: 0 | 1): void => {\n  items.push(item);\n  const last = (items.length === ${length} && item === 1 ? undefined : { item }) as { item: number };\n  last.item += 1;\n};\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { push } from "./push.ts";
          const values = [-3, -2, -1, 0, 1, 2, 3];
          const lists = [[]];
          for (let length = 1; length <= 3; length += 1) lists.push(...lists.filter((list) => list.length === length - 1).flatMap((list) => values.map((value) => [...list, value])));
          const thrown = lists.flatMap((list) => [0, 1].flatMap((item) => { try { push([...list], item); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify([lists.length, ...new Set(thrown)]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "push.ts"), getModel(5));
      expect(getThrown(directory)).toBe("[400]");
      const result = runCli(directory, ["push.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "push.ts"), getModel(4));
      const fault = "TypeError: Cannot read properties of undefined (reading 'item')";
      expect(getThrown(directory)).toBe(JSON.stringify([400, fault]));
      const result = runCli(directory, ["push.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("notes a program's own throw in a later call of a check that changes the module's state", () => {
    const getModel = (thrown: string) =>
      `const createMemo = () => new Map<number, number>();\nconst memo = createMemo();\nexport const square = (n: 0 | 1 | 2) => {\n  memo.set(n, n * n);\n  if (n === 2) ${thrown};\n  return n * n;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { square } from "./memo.ts"; square(0); square(1); square(2);',
        ],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "memo.ts"), getModel('throw new Error("two " + memo.size)'));
      expect(runInNode(directory).stderr).toContain("Error: two 3");
      const result = runCli(directory, ["memo.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('"square throws (not a violation): two 1"');
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "memo.ts"),
        getModel("return (undefined as unknown as { size: number }).size"),
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(runInNode(directory).stderr).toContain(fault);
      const result = runCli(directory, ["memo.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("counts a program's own throw in a step or a check of a model with state as no violation", () => {
    const getModel = (full: string) =>
      `export const stop = () => process.exit();\nlet count = 0;\nexport const bump = (by: 0 | 1) => {\n  if (count >= 2) ${full};\n  count += by;\n};\nexport const read = (n: 0 | 1) => {\n  if (n === 1 && count === 2) throw new Error("read " + count);\n  return count;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { bump, read } from "./counter.ts";
          bump(1); bump(1);
          for (const call of [() => read(1), () => bump(1)]) { try { call(); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "counter.ts"), getModel('throw new Error("full " + count)'));
      expect(runInNode(directory)).toBe("Error: read 2\nError: full 2\n");
      const result = runCli(directory, ["counter.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("3 distinct states found");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "counter.ts"),
        getModel("return (undefined as unknown as { n: number }).n"),
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'n')";
      expect(runInNode(directory)).toBe(`Error: read 2\n${fault}\n`);
      const result = runCli(directory, ["counter.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(
        `the second argument was:\n"bump throws: ${fault} (arguments <<0>>, at counter.ts:3)"`,
      );
    });
  });

  describe("calls an export by its declared type where a cast hides its function's own parameters", () => {
    const getModel = (read: string) =>
      `import { first } from "./first.ts";\nexport const pick: (items: readonly (0 | 1)[], index: 0 | 1) => number | undefined = ((...args: Array<any>) =>\n  args[0][args[1] + first]${read}) as any;\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { pick } from "./pick.ts";
          const lists = [[]];
          for (let length = 1; length <= 3; length += 1) lists.push(...lists.filter((list) => list.length === length - 1).flatMap((list) => [[...list, 0], [...list, 1]]));
          const thrown = lists.flatMap((list) => [0, 1].flatMap((index) => { try { pick(list, index); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify([...new Set(thrown)]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
    const writeModel = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "first.ts"), "export const first = 0;\n");
      writeFileSync(join(directory, "pick.ts"), getModel(read));
      return directory;
    };

    it("agrees with Node", () => {
      const directory = writeModel("");
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["pick.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModel(".valueOf()");
      const fault = "TypeError: Cannot read properties of undefined (reading 'valueOf')";
      expect(getThrown(directory)).toBe(JSON.stringify([fault]));
      const result = runCli(directory, ["pick.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("constructs a value with the exports of a module that the checked file reaches only through another", () => {
    const writeModules = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "counter.ts"),
        "export interface Counter {\n  readonly count: number;\n  next(): Counter;\n}\nexport const makeCounter = (count: 0 | 1): Counter => ({ count, next: () => makeCounter(1) });\n",
      );
      writeFileSync(
        join(directory, "label.ts"),
        'import { makeCounter } from "./counter.ts";\nexport const label = makeCounter(0).count === 0 ? "n" : "m";\n',
      );
      writeFileSync(
        join(directory, "read.ts"),
        `import type { Counter } from "./counter.ts";\nimport { label } from "./label.ts";\nexport const read = (counter: Counter) => \`\${label}\${${read}.next().count}\`;\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { makeCounter } from "./counter.ts";
          import { read } from "./read.ts";
          for (const count of [0, 1]) { try { console.log(read(makeCounter(count))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("counter");
      expect(runInNode(directory)).toBe("n1\nn1\n");
      const result = runCli(directory, ["read.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls read with Counter := import("./counter.ts").makeCounter(count)',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules("(counter.count === 1 ? undefined : counter)!");
      const fault = "TypeError: Cannot read properties of undefined (reading 'next')";
      expect(runInNode(directory)).toBe(`n1\n${fault}\n`);
      const result = runCli(directory, ["read.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("constructs a value with the class of a module that the checked file imports only for a type", () => {
    const writeModules = (grow: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "limit.ts"),
        "export class Limit {\n  count = 0;\n  most: 1 | 2;\n  constructor(most: 1 | 2) {\n    this.most = most;\n  }\n  inc() {\n    this.count++;\n    return this.count <= this.most;\n  }\n}\n",
      );
      writeFileSync(
        join(directory, "manager.ts"),
        'import { Limit } from "./limit.ts";\nexport class Manager {\n  limit: Limit;\n  constructor(limit: Limit) {\n    this.limit = limit;\n  }\n  grow() {\n    return this.limit.inc();\n  }\n}\n',
      );
      writeFileSync(
        join(directory, "grow.ts"),
        `import { Manager } from "./manager.ts";\nexport const grow = (manager: Manager) => ${grow};\n`,
      );
      writeFileSync(
        join(directory, "tsconfig.json"),
        '{ "compilerOptions": { "module": "nodenext", "allowImportingTsExtensions": true, "noEmit": true } }\n',
      );
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { Limit } from "./limit.ts";
          import { Manager } from "./manager.ts";
          import { grow } from "./grow.ts";
          for (const most of [1, 2]) { try { console.log(grow(new Manager(new Limit(most)))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("manager.grow()");
      expect(runInNode(directory)).toBe("true\ntrue\n");
      const result = runCli(directory, ["grow.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls grow with Limit := new import("./limit.ts").Limit(most); Manager := new import("./manager.ts").Manager(limit)',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules(
        "(manager.grow() && manager.grow() ? manager : undefined)!.limit.count",
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'limit')";
      expect(runInNode(directory)).toBe(`${fault}\n2\n`);
      const result = runCli(directory, ["grow.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("call an export with what a function of another file returns", () => {
    const writeModules = (index: string) => {
      const directory = copyFixtures("passing");
      const files = {
        "schema.ts":
          'export interface Schema {\n  kind: "any" | "list";\n  read: () => string;\n}\n',
        "any.ts":
          'import type { Schema } from "./schema.ts";\nexport function any(): Schema {\n  return { kind: "any", read: () => "any" };\n}\n',
        "never.ts":
          'import type { Schema } from "./schema.ts";\nexport default (): Schema => ({ kind: "any", read: () => "never" });\n',
        "first.ts":
          'import type { Schema } from "./schema.ts";\nconst letters: Record<string, string | undefined> = { list: "l" };\nexport const first = (schema: Schema) => letters[schema.kind]!.toUpperCase();\n',
        "index.ts": index,
        "run.ts":
          'import { any } from "./any.ts";\nimport { first } from "./index.ts";\ntry {\n  first(any());\n} catch (error) {\n  console.log(String(error));\n}\n',
      };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      return directory;
    };
    const fault = "TypeError: Cannot read properties of undefined (reading 'toUpperCase')";

    it.each([
      ["export *", 'export * from "./any.ts";\n', 'import("./any.ts").any()'],
      ["a name", 'export { any } from "./any.ts";\n', 'import("./any.ts").any()'],
      ["another name", 'export { any as string } from "./any.ts";\n', 'import("./any.ts").any()'],
      [
        "a default export",
        'export { default as never } from "./never.ts";\n',
        'import("./never.ts").default()',
      ],
      ["a namespace", 'export * as schemas from "./any.ts";\n', 'import("./any.ts").any()'],
      [
        "an import",
        'import { any } from "./any.ts";\nexport { any };\n',
        'import("./any.ts").any()',
      ],
      [
        "export * beside a local of the same name",
        'export * from "./any.ts";\nconst any = () => ({ kind: "list" as const, read: () => "list" });\nexport const read = () => any().read();\n',
        'import("./any.ts").any()',
      ],
    ])("calls a function that the file re-exports by %s", (_title, reexport, call) => {
      const directory = writeModules(`${reexport}export { first } from "./first.ts";\n`);
      expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
      const result = runCli(directory, ["index.ts"]);
      expect(result.stdout).toContain(`tla-ts calls first with Schema := ${call}\n`);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`"first throws: ${fault}"\n`);
    });

    it("unwraps a value with a function that the file only re-exports", () => {
      const directory = copyFixtures("passing");
      const files = {
        "task.ts":
          "export interface Task<A> {\n  readonly value: A;\n}\nexport interface Id {\n  readonly id: number;\n  read(): number;\n}\nexport const makeTask = (id: 0 | 1): Task<Id> => ({ value: { id, read: () => id } });\nexport const runTask = <A>(task: Task<A>): A => task.value;\nexport const show = (value: Id) => [value][value.id].read().toFixed();\n",
        "index.ts": 'export * from "./task.ts";\n',
        "run.ts":
          'import { makeTask, runTask, show } from "./index.ts";\nfor (const id of [0, 1] as const) {\n  try {\n    show(runTask(makeTask(id)));\n  } catch (error) {\n    console.log(id, String(error));\n  }\n}\n',
      };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      const unread = "TypeError: Cannot read properties of undefined (reading 'read')";
      expect(runNode(directory, "run.ts").stdout).toBe(`1 ${unread}\n`);
      const result = runCli(directory, ["index.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls show with Id := import("./task.ts").runTask(import("./task.ts").makeTask(id))\n',
      );
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`"show throws: ${unread}"\n`);
    });
  });

  it("shows the arguments of the call that throws", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "pick.ts"),
      'const limits: Record<string, number | undefined> = { a: 3 };\nexport const pick = (name: "a" | "b", count: 1 | 2) =>\n  count === 2 ? (limits[name] as number).toFixed(count) : name;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { pick } from "./pick.ts";\nfor (const name of ["a", "b"] as const) for (const count of [1, 2] as const) {\n  try {\n    pick(name, count);\n  } catch (error) {\n    console.log(name, count, String(error));\n  }\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
    expect(runNode(directory, "run.ts").stdout).toBe(`b 2 ${fault}\n`);
    const result = runCli(directory, ["pick.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"pick throws: ${fault}"\n[function |-> "pick", arguments |-> <<"b", 2>>, at |-> "pick.ts:2"]\n`,
    );
  });

  it("stops where every value that a constructor builds throws, as no call of the export can run", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nexport const use = (limit: Limit) => limit.most.toFixed(-1);\n',
    );
    const result = runCli(directory, ["use.ts"]);
    expect(result.stdout).toContain("tla-ts calls use with Limit := new Limit(most)");
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(
      "tla-ts can't check any export of use.ts: it calls no function that it exports, for the reasons above\n",
    );
  });

  it("skips only the export whose parameter takes no value, and checks the others", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nexport const use = (limit: Limit) => limit.most.toFixed(-1);\nexport const pick = (count: 1 | 2) => [count][count].toFixed();\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { pick } from "./use.ts";\ntry {\n  pick(1);\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["use.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(`"pick throws: ${fault}"\n`);
    expect(result.stdout).not.toContain("use throws");
  });

  it("counts a skipped export out of the functions that a passing check calls", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nexport const use = (limit: Limit) => limit.most.toFixed(-1);\nexport const half = (count: 1 | 2) => count / 2;\n',
    );
    const result = runCli(directory, ["use.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(
      "tla-ts checks 1 of the 2 functions that use.ts exports: the lines above say why it calls none of the others\n",
    );
  });

  it("takes no step of a skipped export, and checks the steps of the others", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nclass Counter {\n  count = 0;\n  calls = 0;\n  bump(by: number) {\n    this.count = (this.count + by) % 7;\n    this.calls = Math.min(this.calls + 1, 2);\n    const items: number[][] = [[1]];\n    return this.calls === 2 && this.count === 4 ? items[1][0] : this.count;\n  }\n}\nconst total = new Counter();\nexport const use = (limit: Limit) => total.bump(limit.most);\nexport const add = (by: 1 | 2) => total.bump(by);\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { add } from "./use.ts";\nadd(2);\ntry {\n  add(2);\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading '0')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["use.ts"]);
    expect(result.stdout).not.toContain("tla-ts can't build a value with new Limit");
    expect(result.status).toBe(14);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(`the second argument was:\n"${fault}"\n`);
    expect(result.stdout).toContain("State 2: <add(2) line ");
  });

  describe("skips a check in every state whose parameter takes no value, and checks the others", () => {
    const NOTE = `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`;
    const FAULT = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
    const writeFiles = (use: string, pick: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "limit.ts"),
        'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
      );
      writeFileSync(join(directory, "seen.ts"), "export const seen = new Map<string, number>();\n");
      writeFileSync(
        join(directory, "use.ts"),
        `import { Limit } from "./limit.ts";\nimport { seen } from "./seen.ts";\nlet total = 0;\nexport const use = (limit: Limit) => limit.most.toFixed(-1) + ${use};\nexport const add = () => {\n  if (total < 2) total += 1;\n};\nexport const pick = (count: 0 | 1) => ${pick};\n`,
      );
      return directory;
    };
    const callInNode = (directory: string, calls: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { Limit } = await import("./limit.ts"); const { add, pick } = await import("./use.ts"); for (const most of [1, 2]) try { new Limit(most); } catch (error) { console.log(error.message); } try { ${calls} console.log("passes"); } catch (error) { console.log(String(error)); }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it.each([
      ["a variable of the file", "total"],
      ["a variable that it imports", "seen.size"],
    ])("where the check reads %s", (_name, use) => {
      const directory = writeFiles(use, "count + total");
      expect(callInNode(directory, "pick(1);")).toBe("most is below 3\nmost is below 3\npasses\n");
      const result = runCli(directory, ["use.ts"]);
      expect(result.stdout.split(NOTE)).toHaveLength(2);
      expect(result.stdout).not.toContain("tla-ts can't build a value with new Limit");
      expect(result.stdout).toContain("3 distinct states found, 0 states left on queue");
      expect(result.stdout).toContain(
        "tla-ts checks 2 of the 3 functions that use.ts exports: the lines above say why it calls none of the others\n",
      );
      expect(result.status).toBe(0);
    });

    it("and still finds a check that throws in a later state", () => {
      const directory = writeFiles("seen.size", "[1, 2][total + count].toFixed()");
      expect(callInNode(directory, "pick(1);")).toBe("most is below 3\nmost is below 3\npasses\n");
      expect(callInNode(directory, "add(); pick(1);")).toBe(
        `most is below 3\nmost is below 3\n${FAULT}\n`,
      );
      const result = runCli(directory, ["use.ts"]);
      expect(result.stdout.split(NOTE)).toHaveLength(2);
      expect(result.stdout).toContain(FAULT);
      expect(result.stdout).toContain("State 2: <add line ");
      expect(result.status).toBe(14);
    });

    it("and still finds a check that throws in the start state", () => {
      const directory = writeFiles("seen.size", "[1][total + count].toFixed()");
      expect(callInNode(directory, "pick(1);")).toBe(
        `most is below 3\nmost is below 3\n${FAULT}\n`,
      );
      const result = runCli(directory, ["use.ts"]);
      expect(result.stdout.split(NOTE)).toHaveLength(2);
      expect(result.stdout).toContain(FAULT);
      expect(result.stdout).not.toContain("State 2:");
      expect(result.status).toBe(14);
    });
  });

  describe("names the action that throws, its arguments and its line", () => {
    const source =
      'let users: { name: string }[] = [{ name: "a" }];\nexport const remove = () => {\n  if (users.length > 0) users.pop();\n};\nexport const rename = (to: "b" | "c") => {\n  users[0].name = to;\n};\nexport const relabel = (to: "b" | "c") => {\n  if (users.length > 0) users[0].name = to;\n};\n';
    const fault = "TypeError: Cannot set properties of undefined (setting 'name')";
    it.each([
      ["", fault, 14],
      ["-strictThrows", "Cannot set properties of undefined (setting 'name')", 14],
    ])("as the stateless check does %s", (flag, shown, status) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "fault.ts"), source);
      writeFileSync(
        join(directory, "run.ts"),
        'import { remove, rename } from "./fault.ts";\nremove();\ntry {\n  rename("b");\n} catch (error) {\n  console.log(String(error));\n}\n',
      );
      expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
      const result = runCli(directory, [...(flag === "" ? [] : [flag]), "fault.ts"]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        `the second argument was:\n"rename throws: ${shown} (arguments <<\\"c\\">>, at fault.ts:5)"\n`,
      );
    });
  });

  describe("stops rather than skips an export whose parameter takes other values than the constructor's", () => {
    it.each([
      ["an empty array", "(limits: readonly Limit[]) => limits.length"],
      ["undefined", "(box: { readonly limit: Limit } | undefined) => box === undefined"],
    ])("such as %s", (_name, use) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "limit.ts"),
        'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
      );
      writeFileSync(
        join(directory, "use.ts"),
        `import { Limit } from "./limit.ts";\nexport const use = ${use};\nexport const half = (count: 1 | 2) => count / 2;\n`,
      );
      const result = runCli(directory, ["use.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't build a value with new Limit, as every call of it throws: most is below 3",
      );
      expect(result.stdout).not.toContain("tla-ts calls no use");
    });
  });

  it("notes rather than skips an export whose constructor takes values it can't list", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "tree.ts"),
      'export class Tree {\n  kids: Tree[];\n  constructor(kids: Tree[]) {\n    if (kids.length < 3) throw new RangeError("too few kids");\n    this.kids = kids;\n  }\n}\nexport const count = (tree: Tree) => tree.kids.length;\n',
    );
    const result = runCli(directory, ["tree.ts"]);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "tla-ts calls no count: its parameter tree is an instance of a class, whose values tla-ts can't list\n",
    );
    expect(result.stdout).not.toContain("takes no value");
  });

  it("calls an export with its union's other values where every value that a factory builds throws", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "box.ts"),
      'export interface Box {\n  readonly value: number;\n  read(): number;\n}\nexport const parse = (text: string): Box => {\n  if (!/^[0-9]+$/.test(text)) throw new SyntaxError("text holds no digits");\n  const value = Number(text);\n  return { value, read: () => value };\n};\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { type Box } from "./box.ts";\nexport const use = (box: Box | undefined) => box!.value;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { use } from "./use.ts";\ntry {\n  use(undefined);\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'value')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["use.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"use throws: ${fault}"\n[function |-> "use", arguments |-> <<Undefined>>, at |-> "use.ts:2"]\n`,
    );
  });

  it("agrees with Node where a generic factory builds a subtype of a type parameter's constraint", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "shape.ts"),
      'export interface Shape<out T, out R = never> {\n  readonly "Type": T;\n  readonly "Services": R;\n}\nexport interface Literal<L extends string> extends Shape<L> {\n  readonly literal: L;\n}\nexport const Literal = <L extends string>(literal: L) => ({ literal }) as Literal<L>;\nexport const shout = <S extends Shape<unknown>>(shape: S) =>\n  ("literal" in shape && shape.literal === "b" ? undefined : shape)!.toString();\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { Literal, shout } from "./shape.ts";\nfor (const literal of ["", "a", "b"]) {\n  try {\n    shout(Literal(literal));\n  } catch (error) {\n    console.log(literal, String(error));\n  }\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toString')";
    expect(runNode(directory, "run.ts").stdout).toBe(`b ${fault}\n`);
    const result = runCli(directory, ["shape.ts"]);
    expect(result.stdout).toContain("tla-ts calls shout with ");
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"shout throws: ${fault}"`);
  });

  it("builds a type's values with a later module's factories of that type before a subtype's generic factory", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "task.ts"),
      "export interface Task {\n  run(): number;\n}\nexport const succeed = (value: 1 | 2): Task => ({ run: () => value });\n",
    );
    writeFileSync(
      join(directory, "reference.ts"),
      'import type { Task } from "./task.ts";\nexport interface Reference<S> extends Task {\n  readonly key: S;\n}\nexport const Reference = <S extends string>(key: S): Reference<S> => ({ key, run: () => 0 });\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Reference } from "./reference.ts";\nimport { succeed, type Task } from "./task.ts";\nexport const keyed = Reference("a");\nexport const made = succeed(1);\nexport const use = (task: Task) => (task.run() === 2 ? undefined : task)!.run();\n',
    );
    const result = runCli(directory, ["use.ts"]);
    expect(result.stdout).toContain("tla-ts calls use with Task := succeed(value)\n");
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"use throws: TypeError: Cannot read properties of undefined (reading 'run')"`,
    );
  });

  it("builds a value with a factory whose type argument is a member of a type parameter's constraint", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export type Kind = "directed" | "undirected";\nexport interface Graph<out N, T extends Kind = "directed"> extends Iterable<N> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<N>;\n}\nexport const directed = <N>(): Graph<N, "directed"> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const size = <N, T extends Kind>(graph: Graph<N, T>) =>\n  (graph.edges.length === 0 ? undefined : graph)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { directed, size } from "./graph.ts";\ntry {\n  size(directed());\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain("tla-ts calls size only with Graph<N, T> := directed()\n");
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("builds a value with a factory whose type parameter's constraint holds the wanted type argument", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export type Kind = "directed" | "undirected";\nexport interface Graph<T extends Kind> extends Iterable<number> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<number>;\n}\nexport interface MutableGraph<in out T extends Kind> extends Iterable<number> {\n  readonly type: T;\n  readonly edges: Array<number>;\n}\nexport const directed = (): Graph<"directed"> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const beginMutation = <T extends Kind>(graph: Graph<T>): MutableGraph<T> => ({\n  type: graph.type,\n  edges: [...graph.edges],\n  *[Symbol.iterator]() {},\n});\nexport const size = <T extends Kind>(mutable: MutableGraph<T>) =>\n  (mutable.edges.length === 0 ? undefined : mutable)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { beginMutation, directed, size } from "./graph.ts";\ntry {\n  size(beginMutation(directed()));\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls size only with Graph<T> := directed(); MutableGraph<T> := beginMutation(graph)\n",
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("builds a value with a factory that returns it through a type alias", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export interface Graph<out N, T extends "directed" | "undirected"> extends Iterable<N> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<N>;\n}\nexport type DirectedGraph<N> = Graph<N, "directed">;\nexport const directed = <N>(): DirectedGraph<N> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const size = (graph: Graph<number, "directed">) =>\n  (graph.edges.length === 0 ? undefined : graph)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { directed, size } from "./graph.ts";\ntry {\n  size(directed());\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain(
      'tla-ts calls size with Graph<number, "directed"> := directed()\n',
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("builds a value with no factory whose return type fits a type argument only through an indexed access's constraint", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "getter.ts"),
      'export interface Box<out A> {\n  readonly value: A;\n}\nexport const boxNumber = (): Box<number> => ({ value: 1 });\nexport interface Getter<out T> {\n  readonly get: (input: string) => Box<T | undefined>;\n}\nexport const passthrough = <T>(): Getter<T> => ({ get: () => ({ value: undefined }) });\nexport const fromBox = <T>(box: Box<T>): Getter<T> => ({ get: () => box });\ninterface Constraint {\n  readonly Type: unknown;\n}\nexport const decode = <S extends Constraint>(getter: Getter<S["Type"]>) => getter.get("a").value;\n',
    );
    const result = runCli(directory, ["getter.ts"]);
    expect(result.stdout).toContain(
      'tla-ts calls decode with Getter<S["Type"]> := passthrough()\n',
    );
    expect(result.status).toBe(0);
  });

  describe("calls a function with every factory that takes no parameters", () => {
    const smallBox = `export interface Box {
  readonly size: number;
  open(): string;
}

export const makeSmall = (): Box => ({ size: 1, open: () => "small" });
`;
    const largeBox = `import type { Box } from "./box.ts";

export const makeLarge = (): Box => ({ size: 9, open: () => "large" });
`;
    const hugeBoxes = `${largeBox}export const makeHuge = (): Box => ({ size: 10, open: () => "huge" });
export const makeGiant = (): Box => ({ size: 11, open: () => "giant" });
`;
    const sizedBox = `import type { Box } from "./box.ts";

export const makeSized = (size: number): Box => ({ size, open: () => "sized" });
`;
    const prices = "const prices = new Map([[1, { cents: 100 }]]);";
    const fault = "TypeError: Cannot read properties of undefined (reading 'cents')";
    const check = (files: Record<string, string>, call: string) => {
      const directory = copyFixtures("passing");
      for (const [name, source] of Object.entries(files)) {
        writeFileSync(join(directory, name), source);
      }
      writeFileSync(
        join(directory, "run.ts"),
        `import * as api from "./price.ts";
import * as large from "./large.ts";
try {
  ${call};
} catch (error) {
  console.log(String(error));
}
`,
      );
      expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
      return runCli(directory, ["price.ts"]);
    };
    const boxImport = 'import { makeSmall, type Box } from "./box.ts";';
    const largeImport = 'import { makeLarge } from "./large.ts";';

    it.each([
      ["first", `${largeImport}\n${boxImport}`, "makeLarge(), makeSmall()"],
      ["last", `${boxImport}\n${largeImport}`, "makeSmall(), makeLarge()"],
    ])("from the module that it imports %s", (_position, imports, factories) => {
      const result = check(
        {
          "box.ts": smallBox,
          "large.ts": largeBox,
          "price.ts": `${imports}
${prices}
export const getTotal = (): number => makeSmall().size + makeLarge().size;
export const getPrice = (box: Box): number => prices.get(box.size)!.cents;
`,
        },
        "api.getPrice(large.makeLarge())",
      );
      expect(result.stdout).toContain(`tla-ts calls getPrice with Box := ${factories}\n`);
      expect(result.stdout).toContain(`"getPrice throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it("in lists of lists", () => {
      const result = check(
        {
          "box.ts": smallBox,
          "large.ts": largeBox,
          "price.ts": `${boxImport}
${largeImport}
${prices}
export const getTotal = (): number => makeSmall().size + makeLarge().size;
export const getPrice = (rows: Box[][]): number =>
  rows.flat().length === 4 && rows[0][0].size === 1 ? prices.get(rows[1][1].size)!.cents : 0;
`,
        },
        "const box = { size: 1, open: () => 'small' }; api.getPrice([[box, box], [box, large.makeLarge()]])",
      );
      expect(result.stdout).toContain(
        "tla-ts calls getPrice with Box := makeSmall(), makeLarge(); ",
      );
      expect(result.stdout).toContain(`"getPrice throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it("but only once if two names stand for the same factory", () => {
      const result = check(
        {
          "box.ts": smallBox,
          "large.ts": `import * as boxes from "./box.ts";
export const makeAgain = boxes.makeSmall;
${largeBox}`,
          "price.ts": `${boxImport}
import { makeAgain, makeLarge } from "./large.ts";
${prices}
export const getTotal = (): number => makeSmall().size + makeAgain().size + makeLarge().size;
export const getPrice = (box: Box): number => prices.get(box.size)!.cents;
`,
        },
        "api.getPrice(large.makeLarge())",
      );
      expect(result.stdout).toContain(
        "tla-ts calls getPrice with Box := makeSmall(), makeLarge()\n",
      );
      expect(result.stdout).toContain(`"getPrice throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it("with both if an object has the type of the other module", () => {
      const result = check(
        {
          "box.ts": smallBox,
          "large.ts": `import type * as boxes from "./box.ts";
const fake: typeof boxes = { makeSmall: () => ({ size: 9, open: () => "large" }) };
export const makeLarge = fake.makeSmall;
`,
          "price.ts": `${boxImport}
${largeImport}
${prices}
export const getTotal = (): number => makeSmall().size + makeLarge().size;
export const getPrice = (box: Box): number => prices.get(box.size)!.cents;
`,
        },
        "api.getPrice(large.makeLarge())",
      );
      expect(result.stdout).toContain(
        "tla-ts calls getPrice with Box := makeSmall(), makeLarge()\n",
      );
      expect(result.stdout).toContain(`"getPrice throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it("but not with an imported one if the file has its own", () => {
      const result = check(
        {
          "box.ts": smallBox,
          "large.ts": largeBox,
          "price.ts": `${boxImport}
${largeImport}
${prices}
export const makeOwn = (): Box => ({ size: 9, open: () => "own" });
export const getTotal = (): number => makeSmall().size + makeLarge().size;
export const getPrice = (box: Box): number => prices.get(box.size)!.cents;
`,
        },
        "api.getPrice(api.makeOwn())",
      );
      expect(result.stdout).toContain("tla-ts calls getPrice with Box := makeOwn()\n");
      expect(result.stdout).toContain(`"getPrice throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it("unless the function would then get smaller values", () => {
      const result = check(
        {
          "box.ts": smallBox,
          "large.ts": hugeBoxes,
          "sized.ts": sizedBox,
          "price.ts": `import { makeSized } from "./sized.ts";
${boxImport}
import { makeLarge, makeHuge, makeGiant } from "./large.ts";
const prices = new Map([-3, -2, -1, 0, 1, 2].map((size) => [size, { cents: 100 }]));
export const getTotal = (): number =>
  [makeSized(0), makeSmall(), makeLarge(), makeHuge(), makeGiant()].reduce((total, box) => total + box.size, 0);
export const getPrice = (first: Box, second: Box, third: Box, fourth: Box): number =>
  [first, second, third, fourth].filter((box) => box.size !== 3).length === 0
    ? prices.get(first.size)!.cents
    : 0;
`,
        },
        "const { makeSized } = await import('./sized.ts'); const box = makeSized(3); api.getPrice(box, box, box, box)",
      );
      expect(result.stdout).toContain("tla-ts calls getPrice with Box := makeSized(size)\n");
      expect(result.stdout).toContain(`"getPrice throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it("unless the function would then get no values", () => {
      const fields = Array.from({ length: 8 }, (_value, index) => `box${index}`);
      const result = check(
        {
          "box.ts": smallBox,
          "large.ts": hugeBoxes,
          "sized.ts": sizedBox,
          "price.ts": `import { makeSized } from "./sized.ts";
${boxImport}
import { makeLarge, makeHuge, makeGiant } from "./large.ts";
const prices = new Map([-3, -2, -1, 1, 2, 3, 9, 10, 11].map((size) => [size, { cents: 100 }]));
export interface Order {
${fields.map((field) => `  readonly ${field}: Box;`).join("\n")}
}
export const getTotal = (): number =>
  [makeSized(0), makeSmall(), makeLarge(), makeHuge(), makeGiant()].reduce((total, box) => total + box.size, 0);
export const getFirstSize = (order: Order): number => order.box0.size;
export const getPrice = (order: Order): number => prices.get(order.box0.size)!.cents;
`,
        },
        `const { makeSized } = await import("./sized.ts"); const box = makeSized(0); api.getPrice({ ${fields.map((field) => `${field}: box`).join(", ")} })`,
      );
      expect(result.stdout).toContain("tla-ts calls getPrice with Box := makeSized(size); ");
      expect(result.stdout).toContain(`"getPrice throws: ${fault}"`);
      expect(result.status).toBe(10);
    });
  });

  describe("calls a function whose parameter's type its factories cover only in part, and doesn't count it as checked", () => {
    const box =
      "export interface Box<out A> {\n  readonly value: A;\n}\nexport const boxOf = <A>(value: A): Box<A> => ({ value });\n";
    const unknownConstraint = "interface Constraint {\n  readonly Type: unknown;\n}\n";
    const booleanConstraint = "interface Constraint {\n  readonly Type: boolean;\n}\n";
    const boxNumber = "export const boxNumber = (): Box<number> => ({ value: 1 });\n";
    const boxTrue = "export const boxTrue = (): Box<true> => ({ value: true });\n";
    const getDecode = (type: string, test: string) =>
      `export const decode = <S extends Constraint>(box: Box<${type}>) =>\n  (${test} ? box : undefined)!.value;\n`;
    const fault = "TypeError: Cannot read properties of undefined (reading 'value')";
    const check = (source: string, call: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), source);
      writeFileSync(
        join(directory, "run.ts"),
        `import * as api from "./box.ts";\ntry {\n  ${call};\n} catch (error) {\n  console.log(String(error));\n}\n`,
      );
      expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
      return runCli(directory, ["box.ts"]);
    };

    it.each([
      [
        'S["Type"]',
        "boxNumber()",
        `${boxNumber}${unknownConstraint}`,
        "box.value === 1",
        "api.decode<{ Type: number }>(api.boxOf(0))",
      ],
      [
        'S["Type"]["inner"]',
        "boxNumber()",
        `${boxNumber}interface Constraint {\n  readonly Type: { readonly inner: unknown };\n}\n`,
        "box.value === 1",
        "api.decode<{ Type: { inner: number } }>(api.boxOf(0))",
      ],
      [
        "keyof S",
        "boxName()",
        `export const boxName = (): Box<"Type"> => ({ value: "Type" });\n${unknownConstraint}`,
        'box.value === "Type"',
        'api.decode<{ Type: number; other: number }>(api.boxOf<"Type" | "other">("other"))',
      ],
      [
        'S["Type"] extends string ? number : string | number',
        "boxNumber()",
        `${boxNumber}${unknownConstraint}`,
        "box.value === 1",
        "api.decode<{ Type: string }>(api.boxOf(0))",
      ],
      [
        '(S & Extra)["Type"]',
        "boxNumber()",
        `${boxNumber}${unknownConstraint}interface Extra {\n  readonly extra: number;\n}\n`,
        "box.value === 1",
        "api.decode<{ Type: number }>(api.boxOf(0))",
      ],
      [
        'S["Type"] | undefined',
        "boxNumber()",
        `${boxNumber}${unknownConstraint}`,
        "box.value === 1",
        "api.decode<{ Type: number }>(api.boxOf<number | undefined>(0))",
      ],
      [
        'S["Type"][]',
        "boxNumbers()",
        `export const boxNumbers = (): Box<number[]> => ({ value: [1] });\n${unknownConstraint}`,
        "box.value.length === 1",
        "api.decode<{ Type: number }>(api.boxOf<number[]>([]))",
      ],
      [
        '{ readonly inner: S["Type"]; }',
        "boxField()",
        `export const boxField = (): Box<{ readonly inner: number }> => ({ value: { inner: 1 } });\n${unknownConstraint}`,
        "box.value.inner === 1",
        "api.decode<{ Type: number }>(api.boxOf({ inner: 0 }))",
      ],
      [
        'S["Type"]',
        "boxTrue()",
        `${boxTrue}${booleanConstraint}`,
        "box.value === true",
        "api.decode<{ Type: boolean }>(api.boxOf(false))",
      ],
    ])("Box<%s> from %s", (type, factory, declarations, test, call) => {
      const result = check(`${box}${declarations}${getDecode(type, test)}`, call);
      expect(result.stdout).toContain(`tla-ts calls decode only with Box<${type}> := ${factory}\n`);
      expect(result.stdout).toContain(
        "tla-ts checks 2 of the 3 functions that box.ts exports: the lines above say which 1 it calls with only some parameter values\n",
      );
      expect(result.status).toBe(0);
    });

    it.each([
      [
        "two factories that cover the type together",
        `${box}${boxTrue}export const boxFalse = (): Box<false> => ({ value: false });\n${booleanConstraint}${getDecode('S["Type"]', "box.value === true")}`,
        "api.decode<{ Type: boolean }>(api.boxFalse())",
        'tla-ts calls decode with Box<S["Type"]> := boxTrue(), boxFalse()\n',
      ],
      [
        "one factory that covers the type",
        `${box}export const boxString = (value: string): Box<string> => ({ value });\ninterface Constraint {\n  readonly Type: string;\n}\n${getDecode('S["Type"]', 'box.value === "a"')}`,
        'api.decode<{ Type: string }>(api.boxString("b"))',
        'tla-ts calls decode with Box<S["Type"]> := boxString(value)\n',
      ],
      [
        "the values of the interface where its factories cover only part of a type parameter's constraint",
        "export interface Box<out A> {\n  readonly value: A;\n  read(): A;\n}\nexport const boxNumber = (): Box<number> => ({ value: 1, read: () => 1 });\nexport const decode = <A extends string | number>(box: Box<A>) =>\n  (box.value === 1 ? box : undefined)!.value;\n",
        'api.decode({ value: "a", read: () => "a" })',
        "tla-ts calls decode with Box<A> := boxNumber(); A := ",
      ],
    ])("finds the fault with %s", (_values, source, call, note) => {
      const result = check(source, call);
      expect(result.stdout).toContain(note);
      expect(result.stdout).toContain(`"decode throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    const checkModules = (boxes: string, source: string, call: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "boxes.ts"),
        `export interface Box<out A> {\n  readonly value: A;\n}\n${boxes}`,
      );
      writeFileSync(join(directory, "box.ts"), source);
      writeFileSync(
        join(directory, "run.ts"),
        `import * as api from "./box.ts";\ntry {\n  ${call};\n} catch (error) {\n  console.log(String(error));\n}\n`,
      );
      expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
      return runCli(directory, ["box.ts"]);
    };

    it.each([
      ["another module's", 'box.value === "z" ? box : undefined', "api.word"],
      ["the nearest module's", 'box.value === "z" ? undefined : box', "api.boxLetter()"],
    ])(
      "finds the fault with %s factory where only the two modules' factories together cover the type",
      (_module, test, argument) => {
        const result = checkModules(
          "export const boxString = (value: string): Box<string> => ({ value });\n",
          `import { boxString, type Box } from "./boxes.ts";\nexport const word = boxString("b");\nexport const boxLetter = (): Box<"z"> => ({ value: "z" });\ninterface Constraint {\n  readonly Type: string;\n}\nexport const decode = <S extends Constraint>(box: Box<S["Type"]>) =>\n  (${test})!.value;\n`,
          `api.decode<{ Type: string }>(${argument})`,
        );
        expect(result.stdout).toContain(
          'tla-ts calls decode with Box<S["Type"]> := boxLetter(), boxString(value)\n',
        );
        expect(result.stdout).toContain(`"decode throws: ${fault}"`);
        expect(result.status).toBe(10);
      },
    );

    it("finds the fault with a factory's value that isn't among the interface's own", () => {
      const result = check(
        "export interface Box<out A> {\n  readonly value: A;\n  read(): A;\n}\nexport const boxNumber = (): Box<number> => ({ value: 99, read: () => 99 });\nexport const decode = <A extends string | number>(box: Box<A>) =>\n  (box.value === 99 ? undefined : box)!.value;\n",
        "api.decode(api.boxNumber())",
      );
      expect(result.stdout).toContain("tla-ts calls decode with Box<A> := boxNumber(); A := ");
      expect(result.stdout).toContain(`"decode throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it.each([
      ["a listed box", 'typeof item.value === "string"', '{ value: "a", read: () => "a" }'],
      ["a factory's box", "item.value === 99", "api.boxNumber()"],
      ["a listed tray", "item.value === true", "{ value: true, read: () => true }"],
      ["a factory's tray", "item.value === false", "api.trayFalse()"],
    ])(
      "finds the fault with %s where the fields of both types hold different kinds of values",
      (_value, test, argument) => {
        const result = check(
          `export interface Box<out A> {\n  readonly value: A;\n  read(): A;\n}\nexport interface Tray<out A> {\n  readonly value: A;\n  read(): A;\n}\nexport const boxNumber = (): Box<number> => ({ value: 99, read: () => 99 });\nexport const trayFalse = (): Tray<false> => ({ value: false, read: () => false });\nexport const decode = <A extends string | number, B extends boolean>(item: Box<A> | Tray<B>) =>\n  (${test} ? undefined : item)!.value;\n`,
          `api.decode(${argument})`,
        );
        expect(result.stdout).toContain(`"decode throws: ${fault}"`);
        expect(result.status).toBe(10);
      },
    );

    it("leaves unused values out of the notes with a box that it reaches twice", () => {
      const result = check(
        'export interface Box<T extends "empty" | "full"> extends Iterable<number> {\n  readonly value: T;\n  readonly sizes: readonly number[];\n}\nexport interface Crate<T extends "empty" | "full"> {\n  readonly box: Box<T>;\n}\nexport const boxEmpty = (): Box<"empty"> => ({\n  value: "empty",\n  sizes: [],\n  *[Symbol.iterator]() {},\n});\nexport const decode = <T extends "empty" | "full">(left: Crate<T>, right: Crate<T>) =>\n  (left.box.value === "empty" ? right.box : undefined)!.value;\n',
        'const crate = { box: { ...api.boxEmpty(), value: "full" } as const };\n  api.decode(crate, crate)',
      );
      expect(result.stdout).toContain("tla-ts calls decode only with Box<T> := boxEmpty()\n");
      expect(result.status).toBe(0);
    });

    it("names an imported factory once", () => {
      const result = checkModules(
        `export const boxOf = <A>(value: A): Box<A> => ({ value });\n${boxNumber}`,
        `import { boxNumber, type Box } from "./boxes.ts";\nexport { boxOf } from "./boxes.ts";\nexport const first = boxNumber();\n${unknownConstraint}${getDecode('S["Type"]', "box.value === 1")}`,
        "api.decode<{ Type: number }>(api.boxOf(0))",
      );
      expect(result.stdout).toContain(
        'tla-ts calls decode only with Box<S["Type"]> := boxNumber()\n',
      );
      expect(result.status).toBe(0);
    });

    it.each([
      ["string", "", "Outcome<never>", '"a"'],
      ["A", "<A,>", "Outcome<never>", '"a"'],
      ["readonly string[]", "", "Outcome<readonly never[]>", '["a"]'],
      ["Promise<string>", "", "Outcome<Promise<never>>", 'Promise.resolve("a")'],
      ["string | number", "", "Outcome<number>", '"a"'],
    ])("Outcome<%s>%s from a factory that returns %s", (argument, parameters, returned, value) => {
      const result = check(
        `export interface Outcome<out A> {\n  readonly value?: A;\n  isDone(): boolean;\n}\nexport const fail = (): ${returned} => ({ isDone: () => false });\nexport const decode = ${parameters}(outcome: Outcome<${argument}>) =>\n  (outcome.isDone() ? undefined : outcome)!.value;\n`,
        `api.decode({ value: ${value}, isDone: () => true })`,
      );
      expect(result.stdout).toContain(
        `tla-ts calls decode only with Outcome<${argument}> := fail()\n`,
      );
      expect(result.stdout).toContain(
        "tla-ts checks 1 of the 2 functions that box.ts exports: the lines above say which 1 it calls with only some parameter values",
      );
      expect(result.status).toBe(0);
    });

    it("doesn't say only where one factory gives each type argument and the other gives never", () => {
      const result = check(
        "export interface Outcome<out A, out E> {\n  readonly value?: A;\n  readonly error?: E;\n  isDone(): boolean;\n}\nexport const fail = (error: string): Outcome<never, string> => ({ error, isDone: () => false });\nexport const succeed = (value: number): Outcome<number, never> => ({ value, isDone: () => true });\nexport const decode = (outcome: Outcome<number, string>) =>\n  (outcome.isDone() ? undefined : outcome)!.value;\n",
        "api.decode(api.succeed(0))",
      );
      expect(result.stdout).toContain(
        "tla-ts calls decode with Outcome<number, string> := fail(error), succeed(value)",
      );
      expect(result.stdout).toContain(`"decode throws: ${fault}"`);
      expect(result.status).toBe(10);
    });

    it("counts a function that can't fail as checked where its factories cover the type", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "box.ts"),
        `${box}${boxTrue}export const boxFalse = (): Box<false> => ({ value: false });\n${booleanConstraint}export const decode = <S extends Constraint>(box: Box<S["Type"]>) => [box.value].length;\n`,
      );
      const result = runCli(directory, ["box.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls decode with Box<S["Type"]> := boxTrue(), boxFalse()\n',
      );
      expect(result.stdout).not.toContain("tla-ts checks ");
      expect(result.status).toBe(0);
    });
  });

  it("lists a NoInfer type argument's values as the type argument's own", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "box.ts"),
      "export interface Box<T> {\n  readonly value: T;\n  read(): T;\n}\nexport const make = <T extends 1 | 2>(value: T): Box<T> => ({ value, read: () => value });\nexport const combine = <T extends 1 | 2>(left: Box<T>, right: Box<NoInfer<T>>) =>\n  (left.read() === right.read() ? undefined : left)!.value + right.value;\n",
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { combine, make } from "./box.ts";\ntry {\n  combine(make(1), make(1));\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'value')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["box.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls combine with T := ({1, 2}); Box<T> := make(value); Box<NoInfer<T>> := make(value)\n",
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"combine throws: ${fault}"`);
  });

  it("builds a NoInfer type argument's value with a factory of the type argument's values", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export interface Graph<T extends "directed" | "undirected"> extends Iterable<number> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<number>;\n}\nexport const directed = (): Graph<"directed"> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const compose = <T extends "directed" | "undirected">(self: Graph<T>, that: Graph<NoInfer<T>>) =>\n  (that.edges.length === 0 ? undefined : self)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { compose, directed } from "./graph.ts";\ntry {\n  compose(directed(), directed());\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls compose only with Graph<T> := directed(); Graph<NoInfer<T>> := directed()\n",
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"compose throws: ${fault}"`);
  });

  it("lists a string-keyed record as the records over the strings it samples", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keys.ts"),
      "export const firstKey = (self: Record<string, number>): string =>\n  Object.keys(self)[0].toUpperCase();\n",
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { firstKey } from "./keys.ts";\ntry {\n  firstKey({});\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toUpperCase')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["keys.ts"]);
    expect(result.stdout).toContain('tla-ts calls firstKey with string keys as {"", "a", "b"}\n');
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"firstKey throws: ${fault}"`);
  });

  it("lists a string-keyed record in a union with a number", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keys.ts"),
      'export const size = (input: number | Record<string, 1>): number =>\n  typeof input === "number" ? input : Object.keys(input)[0].length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { size } from "./keys.ts";\ntry {\n  size({});\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'length')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["keys.ts"]);
    expect(result.stdout).toContain('tla-ts calls size with string keys as {"", "a", "b"}\n');
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("skips a union of an iterable and a string-keyed record, whose values TLC can't compare", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keys.ts"),
      "export const count = (input: Iterable<1 | 2> | Record<string, 1 | 2>): number =>\n  Symbol.iterator in input ? [...input].length : Object.keys(input).length;\nexport const one = (value: 1 | 2): number => value;\n",
    );
    const result = runCli(directory, ["keys.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls no count: its parameter input takes values it can't list: Iterable<1 | 2> | Record<string, 1 | 2> mixes values that TLC can't compare, such as a string and a number\n",
    );
    expect(result.stdout).toContain("tla-ts checks 1 of the 2 functions that keys.ts exports");
    expect(result.status).toBe(0);
  });

  it("lists a mapped type over a string type parameter as a string-keyed record", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keyed.ts"),
      "export type Keyed<K extends string, A> = { readonly [P in K]: A };\nexport const read = <K extends string>(self: Keyed<K, number>, key: K): string =>\n  self[key].toFixed();\n",
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { read } from "./keyed.ts";\ntry {\n  read({}, "a");\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["keyed.ts"]);
    expect(result.stdout).toContain(
      'tla-ts calls read with K := {"", "a", "b"}; string keys as {"", "a", "b"}\n',
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"read throws: ${fault}"`);
  });

  describe("builds a value with a module's other factories where one of them always throws", () => {
    const writeModules = (most: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "box.ts"),
        'export interface Box {\n  readonly value: number;\n  read(): number;\n}\nexport const make = (value: 1 | 2): Box => ({ value, read: () => value });\nexport const broken = (): Box => {\n  throw new TypeError("broken never builds a box");\n};\n',
      );
      writeFileSync(
        join(directory, "use.ts"),
        `import { type Box } from "./box.ts";\nexport const use = (box: Box) => (box.read() > ${most} ? undefined : box)!.value;\n`,
      );
      writeFileSync(
        join(directory, "calls.ts"),
        'import { broken, make } from "./box.ts";\nimport { use } from "./use.ts";\nuse(make(1));\nuse(make(2));\ntry {\n  broken();\n} catch (error) {\n  if (!(error instanceof TypeError)) throw error;\n}\n',
      );
      return directory;
    };

    it("checks the calls that make builds", () => {
      const directory = writeModules(2);
      expect(runNode(directory, "calls.ts").status).toBe(0);
      const result = runCli(directory, ["use.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls use with Box := import("./box.ts").make(value), import("./box.ts").broken()',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("stops where Node stops on a box that make builds", () => {
      const directory = writeModules(1);
      const fault = "TypeError: Cannot read properties of undefined (reading 'value')";
      expect(runNode(directory, "calls.ts").stderr).toContain(fault);
      const result = runCli(directory, ["use.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`"use throws: ${fault}"`);
    });
  });

  describe("constructs a value with the class of a module that a type-only import names", () => {
    const writeModules = (grow: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "limit.ts"),
        "export class Limit {\n  count = 0;\n  most: 1 | 2;\n  constructor(most: 1 | 2) {\n    this.most = most;\n  }\n  inc() {\n    this.count++;\n    return this.count <= this.most;\n  }\n}\n",
      );
      writeFileSync(
        join(directory, "manager.ts"),
        'import type { Limit } from "./limit.ts";\nexport class Manager {\n  limit: Limit;\n  constructor(limit: Limit) {\n    this.limit = limit;\n  }\n  grow() {\n    return this.limit.inc();\n  }\n}\n',
      );
      writeFileSync(
        join(directory, "grow.ts"),
        `import type { Manager } from "./manager.ts";\nexport const grow = (manager: Manager) => ${grow};\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { Limit } from "./limit.ts";
          import { Manager } from "./manager.ts";
          import { grow } from "./grow.ts";
          for (const most of [1, 2]) { try { console.log(grow(new Manager(new Limit(most)))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("manager.grow()");
      expect(runInNode(directory)).toBe("true\ntrue\n");
      const result = runCli(directory, ["grow.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls grow with Limit := new import("./limit.ts").Limit(most); Manager := new import("./manager.ts").Manager(limit)',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules(
        "(manager.grow() && manager.grow() ? manager : undefined)!.limit.count",
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'limit')";
      expect(runInNode(directory)).toBe(`${fault}\n2\n`);
      const result = runCli(directory, ["grow.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  it("builds no value with a module that a type-only import names and that loads the checked file", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
    writeFileSync(
      join(directory, "manager.ts"),
      'import { STEP } from "./grow.ts";\nconst step = STEP;\nexport class Manager {\n  count = 0;\n  grow() {\n    this.count += step;\n    return this.count;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "grow.ts"),
      'import type { Manager } from "./manager.ts";\nexport const STEP = 1;\nexport const grow = (manager: Manager) => manager.grow();\n',
    );
    expect(
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { Manager } from "./manager.ts";\nimport { grow } from "./grow.ts";\nconsole.log(grow(new Manager()));',
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout,
    ).toBe("1\n");
    const result = runCli(directory, ["grow.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls no grow: its parameter manager is an instance of a class, whose values tla-ts can't list",
    );
    expect(result.stdout).not.toContain("before initialization");
  });

  describe("constructs a value with a call that leaves out an optional parameter whose values tla-ts can't list", () => {
    const writeModules = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "box.ts"),
        "export interface Box {\n  readonly size: number;\n  read(): number;\n}\nexport const makeBox = (size: 0 | 1, made?: RegExp): Box => ({ size, read: () => (made === undefined ? size : 0) });\n",
      );
      writeFileSync(
        join(directory, "measure.ts"),
        `import { makeBox, type Box } from "./box.ts";\nexport const empty = makeBox(0);\nexport const measure = (box: Box) => ${read}[box.read()].toFixed();\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { makeBox } from "./box.ts";
          import { measure } from "./measure.ts";
          for (const size of [0, 1]) { try { console.log(measure(makeBox(size))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("[10, 20]");
      expect(runInNode(directory)).toBe("10\n20\n");
      const result = runCli(directory, ["measure.ts"]);
      expect(result.stdout).toContain("tla-ts calls measure with Box := makeBox(size)");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules("[10]");
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      expect(runInNode(directory)).toBe(`10\n${fault}\n`);
      const result = runCli(directory, ["measure.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("constructs an object with the constructors of a type that extends its type", () => {
    const writeModules = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "scope.ts"),
        "export interface Scope {\n  readonly size: number;\n  add(): void;\n}\nexport interface Closeable extends Scope {\n  close(): void;\n}\nexport const makeCloseable = (size: 0 | 1): Closeable => ({ size, add: () => {}, close: () => {} });\n",
      );
      writeFileSync(
        join(directory, "read.ts"),
        `import { makeCloseable, type Scope } from "./scope.ts";\nexport const opened = makeCloseable(0).size;\nexport const read = (scope: Scope) => ${read}[scope.size].toFixed();\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { makeCloseable } from "./scope.ts";
          import { read } from "./read.ts";
          for (const size of [0, 1]) { try { console.log(read(makeCloseable(size))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("[1, 2]");
      expect(runInNode(directory)).toBe("1\n2\n");
      const result = runCli(directory, ["read.ts"]);
      expect(result.stdout).toContain("tla-ts calls read with Scope := makeCloseable(size)");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules("[1]");
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      expect(runInNode(directory)).toBe(`1\n${fault}\n`);
      const result = runCli(directory, ["read.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("calls a callback with an argument that its table doesn't list", () => {
    const checkWith = (source: string, flags: readonly string[]) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "callbacks.ts"), source);
      return runCli(directory, [...flags, "callbacks.ts"]);
    };
    const FLAGS = [[[]], [["-checkTypes"]]];

    it.each(FLAGS)("gives a result that the callback's type allows, with %j", (flags) => {
      const result = checkWith(
        `type Size = 0 | 1 | 2;
type OnSize<A> = (size: number) => A;
export const getNumber = (size: Size, get: OnSize<0 | 1>): number => get(size * 1000);
export const getLength = (size: Size, get: (text: string) => "a" | "bc"): number => get("size " + size).length;
export const getObject = (size: Size, get: OnSize<{ x: 0 | 1 }>): number => get(size * 1000).x;
export const getGeneric = <A>(size: Size, get: OnSize<A>): A => get(size * 1000);
export const getSecond = (size: Size, get: (first: number, second: string) => { x: 1 }): number => get(size * 1000, "b").x;
export const getSettled = async (size: Size, get: OnSize<Promise<{ x: 1 }>>): Promise<number> => (await get(size * 1000)).x;
export const getNothing = (size: Size, get: OnSize<void>): void => get(size * 1000);
export const getUnasked = (size: Size, get: () => { x: 1 }): number => (get as OnSize<{ x: 1 }>)(size).x;
export const getEdges = (get: OnSize<{ x: 1 }>): number => get(NaN).x + get(-0).x;
`,
        flags,
      );
      expect(result.stdout).not.toContain("throws");
      expect(result.stdout).not.toContain("outside its");
      expect(result.stdout).not.toContain("tla-ts calls no");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.status).toBe(0);
    });

    it.each(FLAGS)("passes Duration.match's and matchPair's shape, with %j", (flags) => {
      const result = checkWith(
        `type Size = 0 | 1 | 2;
interface Options<A, B, C, D> {
  readonly onMillis: (millis: number) => A;
  readonly onNanos: (nanos: bigint) => B;
  readonly onInfinity: () => C;
  readonly onNegativeInfinity?: () => D;
}
export const match = <A, B, C, D = C>(size: Size, options: Options<A, B, C, D>): A | B | C | D =>
  size === 0
    ? (options.onNegativeInfinity ?? (options.onInfinity as unknown as () => D))()
    : size === 1
      ? options.onNanos(1000n)
      : options.onMillis(3600000);
export const matchPair = <A, B>(
  size: Size,
  options: {
    readonly onMillis: (self: number, that: number) => A;
    readonly onNanos: (self: bigint, that: bigint) => B;
  },
): A | B => (size === 0 ? options.onNanos(1000n, 1n) : options.onMillis(3600000, size));
`,
        flags,
      );
      expect(result.stdout).toContain("methods as tables of their first argument");
      expect(result.stdout).not.toContain("outside its");
      expect(result.status).toBe(0);
    });

    it.each(FLAGS)("answers a type predicate by its type, with %j", (flags) => {
      const result = checkWith(
        `type Size = 0 | 1 | 2;
const expect = (isRight: boolean) => { if (!isRight) throw new Error("wrong branch"); };
export const isNumber = (size: Size, test: (value: number) => value is number): void => expect(test(size * 1000));
export const isListed = (size: Size, test: (value: number) => value is -1 | 2000): void => expect(test(size * 1000) === (size === 2) && test(-size) === (size === 1));
export const isText = (size: Size, test: (value: string) => value is "size 1" | "\u{1f600}"): void => expect(test("size " + size) === (size === 1) && test("\u{1f600}") && !test(""));
export const isNever = (size: Size, test: (value: number) => value is never): void => expect(test(size * 1000) === false);
export const isNull = (value: null | undefined, test: (value: null | undefined) => value is null): void => expect(test(value) === (value === null));
export const isFlag = (flag: boolean, test: (value: boolean) => value is true): void => expect(test(flag) === flag);
export const isRefined = <A, B extends A>(value: A, test: (value: A) => value is B): boolean => test(value);
`,
        flags,
      );
      expect(result.stdout).not.toContain("throws");
      expect(result.stdout).not.toContain("outside its");
      expect(result.stdout).not.toContain("tla-ts calls no");
      expect(result.status).toBe(0);
    });

    it("keeps its result inside the callback's type in a state", () => {
      const result = checkWith(
        `let seen = 0;
export const next = (get: (value: number) => 1 | 2): void => {
  seen = seen > 1000 ? 0 : seen * 1000 + get(seen * 1000);
};
export const isNumber = (): boolean => typeof seen === "number" && !Number.isNaN(seen);
`,
        [],
      );
      expect(result.stdout).toContain("7 distinct states found, 0 states left on queue.");
      expect(result.status).toBe(0);
    });

    it("still finds what a function of the callback's type can cause", () => {
      const result = checkWith(
        `export const getMaybe = (get: (value: number) => 1 | undefined): number => get(1000) as number;
export const refuse = (get: (value: number) => 1 | 2): void => {
  if (get(1000) === 2) throw new RangeError("two");
};
`,
        [],
      );
      expect(result.stdout).toContain(
        '"getMaybe returns undefined, outside its declared return type number"',
      );
      expect(result.stdout).toContain('"refuse throws (not a violation): two"');
    });
  });

  describe("tells a fraction, a wide integer or a bigint from other values of its kind", () => {
    const checkLiterals = (source: string, flags: readonly string[]) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "literals.ts"), source);
      return runCli(directory, [...flags, "literals.ts"]);
    };
    const FLAGS = [[[]], [["-checkTypes"]]];
    const TYPES = [
      ["0.5", "0.7"],
      ["-1.5", "1.5"],
      ["4294967296", "4294967297"],
      ["-2147483648", "2147483648"],
      ["1e+21", "1e+22"],
      ["5n", "7n"],
      ["-5n", "5n"],
    ];
    const getSource = (type: string, value: string) =>
      `export const get = (): ${type} => ${value} as number | bigint as ${type};
export const getBox = (): { x: ${type} } | null => ({ x: ${value} as number | bigint }) as { x: ${type} };
`;

    it.each(TYPES)("accepts %s as the type of its own value", (type) => {
      for (const flags of FLAGS) {
        const result = checkLiterals(getSource(type, type), flags[0]);
        expect(result.stdout).not.toContain("outside its");
        expect(result.status).toBe(0);
      }
    });

    it.each(TYPES)("reports for the type %s that a function returns %s", (type, value) => {
      const result = checkLiterals(getSource(type, value), []);
      expect(result.stdout).toContain(`outside its declared return type ${type}"`);
      expect(result.stdout).toContain(`outside its declared return type { x: ${type} } | null"`);
      expect(checkLiterals(getSource(type, value), ["-checkTypes"]).status).toBe(10);
    });

    it.each(FLAGS)("answers a type predicate by the literal, with %j", (flags) => {
      const result = checkLiterals(
        `type Value = 0 | 1;
const expect = (isRight: boolean) => { if (!isRight) throw new Error("wrong branch"); };
export const isHalf = (value: Value, test: (value: number) => value is 0.5 | -1.5): void => expect(!test(value) && test(0.5) && test(-1.5) && !test(1.5));
export const isWide = (value: Value, test: (value: number) => value is 4294967296): void => expect(!test(value) && test(4294967296) && !test(4294967297));
`,
        flags,
      );
      expect(result.stdout).not.toContain("throws");
      expect(result.stdout).not.toContain("tla-ts calls no");
      expect(result.status).toBe(0);
    });
  });

  describe("calls a callback of an object as a function that returns one value", () => {
    const getModule = (values: string) =>
      `export interface Box {\n  readonly size: number;\n  read(): number;\n}\nexport const makeBox = (size: 0 | 1): Box => ({ size, read: () => size });\nexport const apply = (box: Box, f: (box: Box) => 0 | 1) => ${values}[f(box)].toFixed();\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { apply, makeBox } from "./box.ts";
          for (const value of [0, 1]) { try { console.log(apply(makeBox(0), () => value)); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModule("[1, 2]"));
      expect(runInNode(directory)).toBe("1\n2\n");
      const result = runCli(directory, ["box.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls apply with Box := makeBox(size); callbacks whose first argument no table keys as constants",
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModule("[1]"));
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      expect(runInNode(directory)).toBe(`1\n${fault}\n`);
      const result = runCli(directory, ["box.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("stops listing a type whose methods nest new instances of it without end", () => {
    const chain =
      "export interface Chain<A> {\n  readonly value: A;\n  then<B>(f: (chain: Chain<A>) => Chain<B>): Chain<B>;\n}\nexport const read = (chain: Chain<0 | 1>) => chain.value;\n";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "chain.ts"), chain);
      expect(runNode(directory, "chain.ts").status).toBe(0);
      const result = runCli(directory, ["chain.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls no read: its parameter chain is an object with methods, whose values tla-ts can't list",
      );
      expect(result.status).toBe(75);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "chain.ts"),
        `${chain}export const first = (values: readonly (0 | 1)[]) => values[0].toFixed();\n`,
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      const thrown = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { first } from "./chain.ts";
          try { first([]); } catch (error) { console.log(error.constructor.name + ": " + error.message); }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;
      expect(thrown).toBe(`${fault}\n`);
      const result = runCli(directory, ["chain.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("checks no deadlock of a module, whose exports can always be called again", () => {
    const getModel = (read: string) =>
      `const cache = new Map<string, number>();\nexport const measure = (text: "a" | "b") => {\n  const cached = cache.get(text);\n  if (cached !== undefined) return cached${read};\n  cache.set(text, text.length);\n  return text.length;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { measure } from "./cache.ts";
          for (const text of ["a", "b", "a", "b"]) { try { console.log(measure(text)); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cache.ts"), getModel(""));
      expect(runInNode(directory)).toBe("1\n1\n1\n1\n");
      const result = runCli(directory, ["cache.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("5 distinct states found");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      const checked = runCli(directory, ["-checkDeadlock", "cache.ts"]);
      expect(checked.status).toBe(11);
      expect(checked.stdout).toContain("Error: Deadlock reached.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "cache.ts"),
        getModel(" + (undefined as unknown as { size: number }).size"),
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(runInNode(directory)).toBe(`1\n1\n${fault}\n${fault}\n`);
      const result = runCli(directory, ["cache.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(
        `"measure throws: ${fault} (arguments <<\\"a\\">>, at cache.ts:2)"`,
      );
    });
  });

  describe("checks state variables whose names TLA+ can't spell, as $ and _", () => {
    const getModel = (check: string) =>
      `let b = 0;\nlet $ = 0;\nlet _ = 10;\nexport const bump = () => {\n  if ($ >= 2) return;\n  $ += 1;\n  _ -= 1;\n};\nexport const isKept = () => ${check};\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "names.ts"), getModel("$ + _ === 10 && b === 0"));
      expect(runNode(directory, "names.ts").status).toBe(0);
      const result = runCli(directory, ["-checkDeadlock", "names.ts"]);
      expect(result.status).toBe(11);
      expect(result.stdout).toContain("Error: Deadlock reached.");
      expect(result.stdout).toContain("/\\ $ = 2\n/\\ b = 0\n/\\ _ = 8");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "names.ts"), getModel("$ < 2"));
      const result = runCli(directory, ["names.ts"]);
      expect(result.status).toBe(12);
      expect(result.stdout).toContain("Invariant isKept is violated.");
      expect(result.stdout).toContain("/\\ $ = 2\n/\\ b = 0\n/\\ _ = 8");
    });
  });

  describe.each([
    ["main.cjs", "lib.cjs", 'const lib = require("./lib.cjs");\nconsole.log(lib);\n'],
    ["main.mjs", "lib.mjs", 'import { value } from "./lib.mjs";\nconsole.log(value);\n'],
  ])("exits with Node's code and stderr where %s loads a file that throws", (entry, lib, main) => {
    const getLib = (padding: string) =>
      lib.endsWith(".cjs")
        ? `const value = 1;\n${padding}if (value === 1) {\n  throw new RangeError("from lib");\n}\nmodule.exports = value;\n`
        : `export const value = 1;\n${padding}throw new TypeError("from module");\n`;
    const getRun = (padding: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, entry), main);
      writeFileSync(join(directory, lib), getLib(padding));
      return [getExit(runNode(directory, entry)), getExit(runCli(directory, [entry]))];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun("");
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun("\n\n");
      expect(cli).toEqual(node);
      expect(cli).not.toEqual(getRun("")[1]);
    });
  });

  describe.each([
    [
      "a name that isn't defined",
      "names.mjs",
      (padding: string) => `${padding}describe("x", () => {});\n`,
    ],
    [
      "a name that isn't defined in CommonJS",
      "names.cjs",
      (padding: string) => `${padding}describe("x", () => {});\n`,
    ],
    [
      "a read of a property of null",
      "reads.mjs",
      (padding: string) => `const read = (value) => ${padding}value.x;\nread(null);\n`,
    ],
    [
      "a call of a value that isn't a function",
      "calls.mjs",
      (padding: string) => `const value = 1;\n${padding}value();\n`,
    ],
    [
      "a name that starts its statement",
      "starts.mjs",
      (padding: string) => `const run = () => {\n${padding}  return  missing;\n};\nrun();\n`,
    ],
  ])("prints what Node prints for %s that the engine throws", (_kind, file, getSource) => {
    const getRun = (padding: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), getSource(padding));
      return [getExit(runNode(directory, file)), getExit(runCli(directory, [file]))];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun("");
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun("  ");
      expect(cli).toEqual(node);
      expect(cli).not.toEqual(getRun("")[1]);
    });
  });

  describe("reads the stack of an error that the engine throws", () => {
    const getRun = (column: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "stack.mjs"),
        `const read = () => missing;\ntry {\n  read();\n} catch (error) {\n  const expected = \`ReferenceError: missing is not defined\\n    at read (\${import.meta.url}:1:${column})\\n    at \${import.meta.url}:3:3\`;\n  if (error.stack.split("\\n").slice(0, 3).join("\\n") !== expected) throw new Error("wrong stack");\n}\n`,
      );
      return [getExit(runNode(directory, "stack.mjs")), getExit(runCli(directory, ["stack.mjs"]))];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun(20);
      expect(node[0]).toBe(0);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun(21);
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });
  });

  describe("places the error of an undeclared name as Node does", () => {
    const SHAPES = [
      "() => ({ size: missing })",
      "() => ({ first: 1, size: missing.size })",
      "() => ({ missing })",
      "() => ({ [missing]: 1 })",
      "() => ({ ...missing })",
      "() => ({ first: 1, ...missing })",
      "() => ({ outer: { size: missing } })",
      "() => [...missing]",
      "() => [1, ...missing]",
      "() => `size ${missing}`",
      "() => `${missing} size`",
      "() => new (class { size = missing; })()",
      "() => class { [missing]() {} }",
      "() => (state.size = missing)",
      "() => (state.size = missing(1))",
      "() => (0, missing)",
      "() => typeof missing.size",
      "() => delete missing.size",
      "() => missing.size",
      "() => missing.size.first",
      "() => missing[0]",
      "() => missing + 1",
      "() => missing || 1",
      "() => missing || state || 1",
      "() => (missing ?? 1)",
      "() => ((missing) ? 1 : 2)",
      "() => missing(1)",
      "() => missing.read(1)",
      "() => read(missing(1))",
      "() => state.read(missing(1))",
      "() => 1 + missing(1)",
      "() => ({ size: missing(1) })",
      "() => { const size = missing(1); }",
      "() => { const { size } = missing; }",
      "() => { const [size] = [missing]; }",
      "() => { let size; size = missing; }",
      "() => { let size; size = { missing }; }",
      "() => { while (missing.size) {} }",
      "() => { for (; missing + 1; ) {} }",
      "() => { for (const size of missing.size) {} }",
      "() => { for (const size in missing) {} }",
      "() => { if (!missing) {} }",
      "() => { return missing.size; }",
      "() => { throw missing; }",
      "(size = missing) => size",
      "({ size = missing } = {}) => size",
      "() => 1 && missing",
      "() => (state.size = 1 && missing)",
      "() => read(true ? missing : 1)",
      "() => { let size; size = 1 && `size ${missing(1)}`; }",
      "() => { if (0 || missing) {} }",
      "() => { if ((1 && missing) ?? state) {} }",
      "() => { while (null ?? missing(1)) {} }",
      "() => { while (null ?? missing.size ?? 1) {} }",
      "() => { while (`size ${missing(1)}` && 1) {} }",
      "() => (missing(1) ?? 1) ?? 2",
      "() => ((missing(1), 1), 2)",
      "() => ({ first: 1, ...missing(1) })",
      "() => ({ first: 1, ...(null ?? missing(1)) })",
      "() => ({ first: 1, ...(1 && missing(1)) })",
      "() => [1, ...missing(1)]",
      "() => [1, ...(null ?? missing(1))]",
    ];
    const getSource = (last: string) => `const state = { read: () => 1 };
const read = () => 1;
const shapes = [
${SHAPES.map((shape) => `  ${shape},\n`).join("")}];
const getPlace = (shape) => {
  try {
    shape();
  } catch (error) {
    const [message, frame] = error.stack.split("\\n");
    return message + frame.replace(")", "").split(":").slice(-2).join(":");
  }
  return "no error";
};
const places = shapes.map((shape) => getPlace(shape)).join("\\n");
${last}
`;
    const getPlaces = (directory: string) => {
      writeFileSync(join(directory, "print.mjs"), getSource("console.log(places);"));
      return runNode(directory, "print.mjs").stdout.trim().split("\n");
    };
    const getRun = (directory: string, places: readonly string[]) => {
      writeFileSync(
        join(directory, "places.mjs"),
        getSource(
          `if (places !== ${JSON.stringify(places.join("\n"))}) throw new Error("other places");`,
        ),
      );
      return [
        getExit(runNode(directory, "places.mjs")),
        getExit(runCli(directory, ["places.mjs"])),
      ];
    };

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      const places = getPlaces(directory);
      expect(places).toHaveLength(SHAPES.length);
      expect(
        places.filter((place) => !place.startsWith("ReferenceError: missing is not defined")),
      ).toEqual([]);
      const [node, cli] = getRun(directory, places);
      expect(node[0]).toBe(0);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      const places = getPlaces(directory);
      const [node, cli] = getRun(directory, [...places.slice(0, -1), `${places.at(-1)}0`]);
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it.each([
      ["behind another name in a template", "const text = `size ${new Map(missing(1))}`;\n"],
      ["behind a constant and a name in a condition", "if (1 && (Map && missing(1))) {}\n"],
    ])("leaves out the place of a call %s", (_name, source) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "call.mjs"), source);
      expect(runNode(directory, "call.mjs").status).toBe(1);
      const result = runCli(directory, ["call.mjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain("tla-ts can't print what Node prints");
      expect(result.stderr).toBe("");
    });

    it.each([
      ["an object", "const tags = { size: missing };\n"],
      ["a static field", "export class Box {\n  static size = missing.size;\n}\n"],
      ["an arrow function", "const read = () => missing.size;\nread();\n"],
      ["a loop's condition", "while (missing.size) {}\n"],
    ])("prints the line of an uncaught one in %s", (_name, source) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "uncaught.mjs"), source);
      const node = getExit(runNode(directory, "uncaught.mjs"));
      expect(node[0]).toBe(1);
      expect(getExit(runCli(directory, ["uncaught.mjs"]))).toEqual(node);
    });
  });

  it("collects coverage of a program's own operators within a small heap, as JS.tla's stay unexpanded", () => {
    const directory = copyFixtures("passing");
    cpSync(
      join(import.meta.dirname, "../fixtures/typescript/examples/hour-clock/hour-clock.ts"),
      join(directory, "hour-clock.ts"),
    );
    const result = spawnSync(
      process.execPath,
      ["--max-old-space-size=300", DIST_CLI, "-coverage", "1", "hour-clock.ts"],
      { cwd: directory, encoding: "utf8" },
    );
    expect(getExit(result)).toEqual([0, ""]);
    const statistics = result.stdout.slice(
      result.stdout.indexOf("\n<"),
      result.stdout.indexOf("End of statistics."),
    );
    expect(statistics.replaceAll(/line \d+/g, "line N")).toBe(
      [
        "",
        "<model line N, col 10 to line N, col 14 of module ProgramCode>: 0",
        "<Init line N, col 1 to line N, col 4 of module ProgramCode>: 12:12",
        "  line N, col 9 to line N, col 28 of module ProgramCode: 12",
        "  |line N, col 19 to line N, col 28 of module ProgramCode: 1",
        "<tick line N, col 1 to line N, col 4 of module ProgramCode>: 0:12",
        "  line N, col 9 to line N, col 50 of module ProgramCode: 12",
        "<isHour line N, col 1 to line N, col 6 of module ProgramCode>",
        "  line N, col 11 to line N, col 42 of module ProgramCode: 12",
        "",
      ].join("\n"),
    );
  });

  it("checks a class with hundreds of starting objects within a small heap, as they share it", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "doc.ts"),
      "export class Doc {\n  closed: Record<string, unknown>;\n  indent = 0;\n  constructor(closed: Record<string, unknown> = {}) {\n    this.closed = closed;\n  }\n  indented() {\n    this.indent += 1;\n    this.indent -= 1;\n  }\n}\n",
    );
    const result = spawnSync(
      process.execPath,
      ["--max-old-space-size=165", DIST_CLI, "-workers", "1", "doc.ts"],
      { cwd: directory, encoding: "utf8" },
    );
    expect(getExit(result)).toEqual([0, ""]);
    expect(result.stdout).toContain("1026 states generated, 513 distinct states found");
  });

  describe("stops only the export whose check runs out of the heap that Node gives it", () => {
    const getModule = (isExported: boolean) =>
      `${isExported ? "export " : ""}const diverge = (isLooped: boolean): number => {\n  const out: unknown[] = [];\n  while (isLooped) out.push(out.slice());\n  return out.length;\n};\n\nexport const thrower = (isThrown: boolean): number => {\n  if (isThrown) throw new RangeError("thrown");\n  return 1;\n};\n`;
    const runLimited = (directory: string, options: { isExported: boolean }) => {
      writeFileSync(join(directory, "held.ts"), getModule(options.isExported));
      return spawnSync(
        process.execPath,
        [
          "--max-old-space-size=150",
          DIST_CLI,
          "-strictThrows",
          "-seed",
          "1",
          "-fp",
          "1",
          "held.ts",
        ],
        { cwd: directory, encoding: "utf8" },
      );
    };
    const getChecked = (stdout: string) =>
      stdout
        .split("\n")
        .filter((line) => !line.startsWith("tla-ts "))
        .join("\n")
        .replace(/\[pid: \d+\]/g, "")
        .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "")
        .replace(/Finished in \S+/g, "");

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "held.ts"), getModule(true));
      writeFileSync(
        join(directory, "diverge.mts"),
        'import { diverge } from "./held.ts";\ndiverge(true);\n',
      );
      writeFileSync(
        join(directory, "thrower.mts"),
        'import { thrower } from "./held.ts";\nthrower(true);\n',
      );
      const diverged = spawnSync(process.execPath, ["--max-old-space-size=20", "diverge.mts"], {
        cwd: directory,
        encoding: "utf8",
      });
      expect(diverged.stderr).toContain("JavaScript heap out of memory");
      expect(runNode(directory, "thrower.mts").stderr).toContain("RangeError: thrown");
    });

    it("says it can't check the export, then checks the others", () => {
      const result = runLimited(copyFixtures("passing"), { isExported: true });
      expect(result.stderr).toBe("");
      expect(result.stdout).toMatch(
        /^tla-ts calls no diverge: its check ran out of Node's default heap of \d+ MB\n/,
      );
      expect(result.stdout).toContain("thrower throws: thrown");
      expect(result.status).toBe(10);
    });

    it("prints what a check of the file without the export prints", () => {
      const directory = copyFixtures("passing");
      const held = runLimited(directory, { isExported: true });
      const unexported = runLimited(directory, { isExported: false });
      expect(held.status).toBe(unexported.status);
      expect(getChecked(held.stdout)).toBe(getChecked(unexported.stdout));
    });

    it("checks such a file of a shared run as a run of it alone does", () => {
      const directory = copyFixtures("passing");
      const alone = runLimited(directory, { isExported: true });
      writeFileSync(
        join(directory, "small.ts"),
        "export const isOne = (value: 0 | 1) => value === 1;\n",
      );
      const shared = spawnSync(
        process.execPath,
        [
          "--max-old-space-size=150",
          DIST_CLI,
          "-strictThrows",
          "-seed",
          "1",
          "-fp",
          "1",
          "-shared",
          "small.ts",
          "held.ts",
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const getMasked = (stdout: string) =>
        stdout
          .replace(/\[pid: \d+\]/g, "")
          .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "")
          .replace(/Finished in \S+/g, "");
      expect(shared.status).toBe(alone.status);
      expect(shared.stderr).toBe(alone.stderr);
      expect(getMasked(shared.stdout.split("Checking held.ts\n").at(-1) ?? "")).toBe(
        getMasked(alone.stdout),
      );
    });
  });

  describe("prints the output it holds while it checks the exports when it's interrupted", () => {
    it("prints the header of a check that a signal stops in an export's check", async () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "loop.ts"),
        'export const first = (isThrown: boolean): number => {\n  if (isThrown) throw new RangeError("first");\n  return 1;\n};\n\nexport const loop = (isLooped: boolean): number => {\n  let count = 0;\n  while (isLooped) count += 1;\n  return count;\n};\n',
      );
      const printed = join(directory, "printed.txt");
      const checking = spawn(process.execPath, [DIST_CLI, "-userFile", printed, "loop.ts"], {
        cwd: directory,
      });
      let stdout = "";
      checking.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      const exited = new Promise((resolve) => {
        checking.on("exit", (_code, signal) => resolve(signal));
      });
      while (!existsSync(printed) || !readFileSync(printed, "utf8").includes("first throws")) {
        // HACK: the CLI holds its output while loop's check runs, so the test polls the user file PrintT writes.
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      checking.kill("SIGINT");
      expect(await exited).toBe("SIGINT");
      expect(stdout).toMatch(
        /^TLC2 Version .*\n.*\nParsing file .*loop\.ts\nStarting\.\.\. \(.*\)\n$/,
      );
    });
  });

  describe("streams the output of a check that calls no export", () => {
    it("prints the TLC banner while the model's start still runs", async () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "spin.ts"),
        "const getLimit = () => {\n  let limit = 0;\n  while (limit >= 0) limit += 1;\n  return limit;\n};\nconst limit = getLimit();\nlet count = 0;\n\nexport const step = () => {\n  if (count < limit) count += 1;\n};\n",
      );
      const checking = spawn(process.execPath, [DIST_CLI, "spin.ts"], { cwd: directory });
      const exited = new Promise((resolve) => {
        checking.on("exit", (_code, signal) => resolve(signal));
      });
      const stdout = await new Promise<string>((resolve) => {
        checking.stdout.setEncoding("utf8").once("data", resolve);
      });
      checking.kill("SIGKILL");
      expect(await exited).toBe("SIGKILL");
      expect(stdout).toMatch(/^TLC2 Version /);
    });
  });

  describe("rejects the time zones a model's strings name as Node's Intl does", () => {
    const getModel = (rejected: string) =>
      `export const isZone = (name: string) => {\n  if (name === "") return false;\n  try {\n    new Intl.DateTimeFormat("en-US", { timeZone: name });\n    return true;\n  } catch (error) {\n    ${rejected};\n  }\n};\n`;
    const isRejected = (name: string) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: name });
        return false;
      } catch {
        // HACK: any error means that Node rejects the time zone
        return true;
      }
    };

    it("agrees with Node", () => {
      expect(["a", "b"].every(isRejected)).toBe(true);
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "zone.ts"), getModel("return false"));
      const result = runCli(directory, ["-strictThrows", "zone.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "zone.ts"),
        getModel('throw new Error("rejected " + (error instanceof RangeError))'),
      );
      const result = runCli(directory, ["-strictThrows", "zone.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('the second argument was:\n"rejected true"');
    });
  });

  describe("checks a model whose top level throws as Node throws", () => {
    const getModel = (statement: string) =>
      `export const twice = (n: 0 | 1) => n * 2;\n${statement}\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "throws.ts"), getModel('throw new RangeError("boom");'));
      const node = runNode(directory, "throws.ts");
      expect(node.status).toBe(1);
      expect(node.stderr).toContain("RangeError: boom");
      const result = runCli(directory, ["throws.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        'The first argument of Assert evaluated to FALSE; the second argument was:\n"boom"',
      );
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "throws.ts"), getModel("const isThrown = false;"));
      expect(runNode(directory, "throws.ts").status).toBe(0);
      const result = runCli(directory, ["throws.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain('"boom"');
    });
  });

  describe("checks a CommonJS model's exports as Node calls them", () => {
    const getModel = (limit: number, exported: string) =>
      `let count = 0;\nconst tick = () => {\n  count = count === 3 ? 0 : count + 1;\n};\nconst isBounded = () => count < ${limit};\n${exported}\n`;
    const runNodeModel = (directory: string) => {
      const result = spawnSync(
        process.execPath,
        [
          "-e",
          'const model = require("./model.cjs");\nconsole.log([1, 2, 3].some(() => (model.tick(), !model.isBounded())));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      return result.stdout.trim() === "" ? result.stderr : result.stdout.trim();
    };

    it.each([
      ["exports.tick = tick;\nexports.isBounded = isBounded;"],
      ["module.exports = { tick, isBounded };"],
      ["exports.tick = () => 0;\nmodule.exports = { tick, isBounded };\nexports.tick = () => 0;"],
      [
        "module.exports.tick = tick;\nexports = {};\nexports.tick = () => 0;\nmodule.exports.isBounded = isBounded;",
      ],
      ["module.exports = { tick: tick, isBounded: isBounded };"],
      ["exports.tick = () => tick();\nexports.isBounded = isBounded;"],
      ["module.exports = { tick() {\n  tick();\n}, isBounded };"],
      ["module.exports = { tick: function () {\n  tick();\n}, isBounded: () => isBounded() };"],
      [
        "exports.isBounded = () => true;\nexports.tick = tick;\nexports.isBounded = function () {\n  return isBounded();\n};",
      ],
      [
        "exports.tick = () => {\n  tick();\n  exports.isBounded = isBounded;\n};\nexports.isBounded = () => true;",
      ],
      [
        "exports.tick = function () {\n  new (class {\n    self = this;\n  })();\n  tick();\n};\nexports.isBounded = isBounded;",
      ],
    ])("agrees with Node where %s", (exported) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.cjs"), getModel(3, exported));
      expect(runNodeModel(directory)).toBe("true");
      expect(runCli(directory, ["model.cjs"]).stdout).toContain(
        "Error: Invariant isBounded is violated.",
      );
      writeFileSync(join(directory, "model.cjs"), getModel(4, exported));
      expect(runNodeModel(directory)).toBe("false");
      expect(runCli(directory, ["model.cjs"]).stdout).toContain("No error has been found");
    });

    it.each([["exports"], ["module.exports"]])(
      "shows the module's bindings in a trace where %s holds only named function expressions",
      (target) => {
        const directory = copyFixtures("passing");
        const getNamed = (limit: number) =>
          getModel(
            limit,
            `${target}.tick = function step() {\n  tick();\n};\n${target}.isBounded = function bounded() {\n  return isBounded();\n};`,
          );
        writeFileSync(join(directory, "model.cjs"), getNamed(3));
        expect(runNodeModel(directory)).toBe("true");
        const result = runCli(directory, ["model.cjs"]);
        expect(result.stdout).toContain("Error: Invariant isBounded is violated.");
        expect(result.stdout).toContain("\ncount = 3\n");
        expect(result.stdout).not.toContain("_ALIASEvalError");
        writeFileSync(join(directory, "model.cjs"), getNamed(4));
        expect(runNodeModel(directory)).toBe("false");
        expect(runCli(directory, ["model.cjs"]).stdout).toContain("No error has been found");
      },
    );

    it.each([["exports"], ["module.exports"]])(
      "checks in every state a check that reads %s, with -strictThrows",
      (target) => {
        const getChecked = (limit: number) =>
          getModel(
            3,
            `exports.tick = tick;\nexports.get = () => count;\nexports.check = function () {\n  if (${target}.get() > ${limit}) throw new Error("big");\n  return 1;\n};`,
          );
        // What Node's check throws, ticking the model's module up to three times.
        const getThrownInNode = (directory: string) =>
          spawnSync(
            process.execPath,
            [
              "-e",
              'const model = require("./model.cjs");\ntry {\n  [1, 2, 3].forEach(() => (model.tick(), model.check()));\n  console.log("nothing");\n} catch (error) {\n  console.log(error.message);\n}',
            ],
            { cwd: directory, encoding: "utf8" },
          ).stdout.trim();
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "model.cjs"), getChecked(2));
        expect(getThrownInNode(directory)).toBe("big");
        const result = runCli(directory, ["-strictThrows", "model.cjs"]);
        expect(result.stdout).toContain('the second argument was:\n"big"');
        writeFileSync(join(directory, "model.cjs"), getChecked(3));
        expect(getThrownInNode(directory)).toBe("nothing");
        expect(runCli(directory, ["-strictThrows", "model.cjs"]).stdout).toContain(
          "No error has been found",
        );
      },
    );

    describe.each([
      ["exports.load = LOAD;"],
      ["module.exports.load = LOAD;"],
      ["module.exports = { load: LOAD };"],
      ["const load = LOAD;\nmodule.exports = { load };"],
      [
        "exports.load = (/** @type {boolean} */ flag) => exports.read(flag);\nexports.read = (/** @type {true} */ flag) => (LOAD)(flag);",
      ],
    ])("agrees with Node on a rejected promise where %s", (exported) => {
      const runBoth = (returned: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "model.cjs"),
          `${exported.replace("LOAD", `(/** @type {boolean} */ flag) => (flag ? 1 : ${returned})`)}\n`,
        );
        const node = spawnSync(
          process.execPath,
          [
            "-e",
            'Promise.resolve(require("./model.cjs").load(false)).catch((error) => console.log(error.message));',
          ],
          { cwd: directory, encoding: "utf8" },
        );
        return { node, result: runCli(directory, ["model.cjs"]) };
      };

      it("accepts one that a call returns, which its caller handles", () => {
        const ran = runBoth('Promise.reject(new Error("offline"))');
        expect([ran.node.status, ran.node.stdout]).toEqual([0, "offline\n"]);
        expect(ran.result.stdout).toContain("No error has been found");
        expect(ran.result.status).toBe(0);
      });

      it("fails at one that a call leaves with no handler", () => {
        const ran = runBoth('[void Promise.reject(new Error("offline"))]');
        expect([ran.node.status, ran.node.stderr]).toEqual([
          1,
          expect.stringContaining("Error: offline"),
        ]);
        expect(ran.result.stdout).toContain("a promise is left rejected with no handler: offline");
        expect(ran.result.status).toBe(10);
      });
    });

    // Node's TypeError names the caller's own expression, which no model has.
    it("stops where the key that a check calls holds no function", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.cjs"),
        getModel(
          4,
          "exports.tick = () => {\n  tick();\n  exports.isBounded = 1;\n};\nexports.isBounded = () => isBounded();",
        ),
      );
      expect(runNodeModel(directory)).toContain("TypeError: model.isBounded is not a function");
      const result = runCli(directory, ["model.cjs"]);
      expect(result.stdout).not.toContain("No error has been found");
      expect(result.stdout).toContain(
        "tla-ts can't call module.exports.isBounded, which holds no function as the call reads it",
      );
    });

    it.each([
      [
        "a getter gives",
        "module.exports = { get tick() {\n  return tick;\n}, isBounded };",
        "tla-ts can't check a function that module.exports sets without a binding that names it",
      ],
      [
        "its this is the caller's",
        "exports.tick = function () {\n  this.tick = tick;\n  tick();\n};\nexports.isBounded = isBounded;",
        "tla-ts can't call exports.tick as Node's callers do: its this is the object that each reads it from",
      ],
      [
        "its this is the caller's in a computed key",
        'exports.tick = function () {\n  ({ [(this.tick = tick, "key")]() {} });\n  tick();\n};\nexports.isBounded = isBounded;',
        "tla-ts can't call exports.tick as Node's callers do: its this is the object that each reads it from",
      ],
    ])("stops at a function that %s", (_value, exported, message) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.cjs"), getModel(3, exported));
      expect(runNodeModel(directory)).toBe("true");
      const result = runCli(directory, ["model.cjs"]);
      expect(result.stdout).not.toContain("No error has been found");
      expect(result.stderr).toContain(message);
    });
  });

  it.each([
    ["a function declaration", "function generate(value) {\n  return value.a.b;\n}"],
    ["an arrow function", "const generate = (value) => value.a.b;"],
  ])("stops at a module.exports that holds %s by its name", (_value, declaration) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "generate.cjs"), `${declaration}\nmodule.exports = generate;\n`);
    const result = runCli(directory, ["generate.cjs"]);
    expect(result.stdout).not.toContain("No error has been found");
    expect(result.status).toBe(255);
    expect(result.stderr).toContain(
      "tla-ts can't check a function that module.exports sets without a binding that names it, as exports.name = name names one",
    );
  });

  describe("checks a model whose exports change the state of a module it imports", () => {
    const STORE = [
      "let count: number = 0;",
      "const seen = new WeakMap<object, number>();",
      "const held = new WeakSet<object>();",
      "const cache = new Map<string, number>();",
      "exports.anchor = {};",
      "exports.bump = () => {\n  count = (count + 1) % 4;\n  return count;\n};",
      "exports.restore = () => {\n  const saved = count;\n  count = 3;\n  count = saved;\n  return saved;\n};",
      "exports.remember = (key: object) => {\n  seen.set(key, 3);\n  return 1;\n};",
      "exports.hold = (key: object) => {\n  held.add(key);\n  return 1;\n};",
      "exports.cached = (key: string) => {\n  if (!cache.has(key)) cache.set(key, key.length);\n  return cache.get(key);\n};",
      "exports.get = () => (seen.has(exports.anchor) || held.has(exports.anchor) ? 3 : count);",
      "",
    ].join("\n");
    const OWN = "let turns: number = 0;\nexport const turn = () => {\n  turns = 1 - turns;\n};\n";
    const getModel = (tick: string, own = "") =>
      `import { anchor, bump, cached, get, hold, remember, restore } from "./store.cts";\n${own}export const tick = ${tick};\nexport const isLow = () => get() < 3;\n`;
    // Whether Node, ticking the model's module three times, finds isLow false.
    const isViolatedInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)});\n[1, 2, 3].forEach(() => model.tick());\nconsole.log(model.isLow());`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim() === "false";

    it.each([
      ["returns nothing", "() => {\n  bump();\n}", ""],
      ["returns a value", "() => bump()", ""],
      ["adds a WeakMap entry under a key that existed", "() => remember(anchor)", ""],
      ["adds a WeakSet entry that existed", "() => hold(anchor)", ""],
      ["returns a value and reads the model's state", "() => turns + bump()", OWN],
      ["adds a WeakMap entry and reads the model's state", "() => turns + remember(anchor)", OWN],
    ])("never passes where Node violates an invariant and an export %s", (_value, tick, own) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "store.cts"), STORE);
      writeFileSync(join(directory, "model.ts"), getModel(tick, own));
      expect(isViolatedInNode(directory)).toBe(true);
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout).not.toContain("No error has been found");
      expect(result.stdout).toContain("Error: Invariant isLow is violated.");
    });

    it.each([
      ["changes nothing", "() => get() + 1", ""],
      ["writes what it read back", "() => restore()", ""],
      ["adds a WeakMap entry under a key it makes", "() => remember({})", ""],
      ["adds a WeakSet entry that it makes", "() => hold({})", ""],
      ["fills a cache that a later call reads", '() => cached("ab")', ""],
      ["fills a cache and reads the model's state", '() => turns + cached("ab")', OWN],
    ])("checks an export that returns a value and %s", (_value, tick, own) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "store.cts"), STORE);
      writeFileSync(join(directory, "model.ts"), getModel(tick, own));
      expect(isViolatedInNode(directory)).toBe(false);
      const result = runCli(directory, ["model.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("No error has been found");
    });
  });

  it.each([
    ["f", 2, []],
    ["$small", 2, []],
    ["f", 3, []],
    ["f", 2, ["-simulate", "num=10"]],
    ["f", 0, ["-simulate", "num=10"]],
    ["$small", 2, ["-dfid", "5"]],
    ["f", 0, ["-dfid", "5"]],
  ])(
    "names the invariant %s that holds below %i as the module exports it, with flags %j",
    (name, bound, flags) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "count.ts"),
        `let n = 0;\nexport const inc = () => {\n  if (n < 2) n++;\n};\nexport const ${name} = () => n < ${bound};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const m = await import("./count.ts");\nconst held = [m[${JSON.stringify(name)}]()];\nfor (let step = 0; step < 2; step++) {\n  m.inc();\n  held.push(m[${JSON.stringify(name)}]());\n}\nconsole.log(held.every(Boolean));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const isHeld = node.stdout.trim() === "true";
      const result = runCli(directory, [...flags, "count.ts"]);
      expect(result.status).toBe(isHeld ? 0 : 12);
      expect(result.stdout).toContain(
        isHeld ? "No error has been found" : `Error: Invariant ${name} is violated`,
      );
    },
  );

  it.each(
    [
      [
        "an inline function",
        "const handlers = { double: (value: number) => value * 2 };",
        "handlers.double(1)",
      ],
      ["an accessor", "const box = {\n  get value() {\n    return 2;\n  },\n};", "box.value"],
      ["what Object.freeze returns", "const config = Object.freeze({ max: 2 });", "config.max"],
      [
        "a __proto__ key",
        "const child = { __proto__: { inherited: 1 }, own: 1 };",
        "child.own + Object.getPrototypeOf(child).inherited",
      ],
      ["a Symbol key", 'const tagged = { [Symbol("tag")]: 1, count: 2 };', "tagged.count"],
      ["a Date", "const epoch = new Date(2);", "epoch.getTime()"],
      ["an array with holes", "const sparse = [1, , 2];", "sparse.length - 1"],
    ].flatMap((shape) => [
      [shape[0], shape[2], 2, shape[1]],
      [shape[0], shape[2], 1, shape[1]],
    ]),
  )(
    "checks a binding that keeps %s, where Node finds %s at most %i",
    (_label, value, bound, binding) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "kept.ts"),
        `${binding}\nexport const isKept = () => ${value} <= ${bound};\n`,
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", 'console.log((await import("./kept.ts")).isKept());'],
        { cwd: directory, encoding: "utf8" },
      );
      const isKept = node.stdout.trim() === "true";
      const result = runCli(directory, ["kept.ts"]);
      expect(result.status).toBe(isKept ? 0 : 12);
      expect(result.stdout).toContain(
        isKept
          ? "No error has been found"
          : "Error: Invariant isKept is violated by the initial state:",
      );
    },
  );

  it.each(
    [
      ["Set<1 | 2>", "value.size", 2, "[new Set(), new Set([1]), new Set([2]), new Set([1, 2])]"],
      [
        "ReadonlySet<1 | 2>",
        "(value.has(1) ? 1 : 0) + value.size",
        3,
        "[new Set(), new Set([1]), new Set([2]), new Set([1, 2])]",
      ],
      [
        'Map<"k", 1 | 2>',
        'value.get("k") ?? 0',
        2,
        '[new Map(), new Map([["k", 1]]), new Map([["k", 2]])]',
      ],
      [
        'ReadonlyMap<"k", 1 | 2>',
        "value.size",
        1,
        '[new Map(), new Map([["k", 1]]), new Map([["k", 2]])]',
      ],
    ].flatMap((shape) => [
      [shape[0], shape[1], shape[2], shape[3]],
      [shape[0], shape[1], Number(shape[2]) - 1, shape[3]],
    ]),
  )(
    "checks a parameter of type %s, where %s is at most %i as Node finds",
    (type, value, bound, values) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "count.ts"),
        `export const count = (value: ${type}): number => {\n  const result = ${value};\n  if (result > ${bound}) throw new RangeError("over");\n  return result;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { count } = await import("./count.ts");\nconsole.log(${values}.every((value) => {\n  try {\n    count(value);\n    return true;\n  } catch {\n    return false;\n  }\n}));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const isCounted = node.stdout.trim() === "true";
      const result = runCli(directory, ["-strictThrows", "count.ts"]);
      expect(result.status).toBe(isCounted ? 0 : 10);
      expect(result.stdout).toContain(isCounted ? "No error has been found" : "count throws: over");
    },
  );
});
