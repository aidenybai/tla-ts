import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, getExit, runCli, runNode } from "./typescript-cli-harness";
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

  const getNodeThrows = (directory: string, inputs: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)});\nconst thrown = new Set();\nfor (const input of ${inputs}) {\n  try {\n    model.check(input);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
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
      expect(result.cli.stdout).toContain('the second argument was:\n"tick"');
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

    it("stops where it printed the file's output before the stop, as a run of several files does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.ts"), stepped);
      writeFileSync(
        join(directory, "other.ts"),
        "export const isOne = (value: 1) => value === 1;\n",
      );
      const result = runCli(directory, ["model.ts", "other.ts"]);
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        "\"tla-ts can't keep an object other than one of data properties in a model's lowered state yet\"",
      );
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

  describe("makes a step fair for each value that the set its guard reads can hold", () => {
    const getSource = (type: string, values: string, body: string, extra: string) =>
      `const initial = ["root", "guest"];\nlet users = new Set<${type}>(${values});\n/** @fair */\nexport const remove = (u: ${type}) => {\n  if (!users.has(u)) return;\n  ${body}\n};\n${extra}`;
    const emptied = "/** @eventually */\nexport const emptied = () => users.size === 0;\n";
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
      "let users = new Set<number>([1, 2]);\n/** @fair */\nexport const remove = (u: number) => {\n  if (!users.has(u)) return;\n  users.delete(u);\n};\nexport const restore = () => {\n  if (users.has(1)) return;\n  users.add(1);\n};\n/** @eventually */\nexport const twoGone = () => !users.has(2);\n",
    );
    const result = runCli(directory, ["restore.ts"]);
    expect(result.stdout).toContain("Model checking completed. No error has been found.\n");
    expect(result.stdout).toContain(
      "9 states generated, 5 distinct states found, 0 states left on queue.\n",
    );
    expect(result.status).toBe(0);
  });

  describe("checks a directory as one service", () => {
    const getTraceOutput = (stdout: string) =>
      stdout.replaceAll(/ line \d+, col \d+ to line \d+, col \d+ of module ProgramCode/g, "");
    const trace = `State 1: <Initial predicate>
/\\ openRequests = <<>>
/\\ running = <<>>
/\\ returned = <<>>

State 2: <runs_cancel("a")>
/\\ openRequests = <<"select a">>
/\\ running = <<"runs.cancel(\\"a\\")">>
/\\ returned = <<>>

State 3: <runs_complete("a")>
/\\ openRequests = <<"select a", "update a completed">>
/\\ running = <<"runs.cancel(\\"a\\")", "runs.complete(\\"a\\")">>
/\\ returned = <<>>

State 4: <CompleteRequest>
/\\ openRequests = <<"update a completed", "update a cancelling">>
/\\ running = <<"runs.cancel(\\"a\\")", "runs.complete(\\"a\\")">>
/\\ returned = <<>>

State 5: <CompleteRequest>
/\\ openRequests = <<"update a cancelling">>
/\\ running = <<"runs.cancel(\\"a\\")">>
/\\ returned = <<"runs.complete(\\"a\\") returns undefined">>

State 6: <CompleteRequest>
/\\ openRequests = <<>>
/\\ running = <<>>
/\\ returned = <<"runs.cancel(\\"a\\") returns undefined">>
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
  });
});
