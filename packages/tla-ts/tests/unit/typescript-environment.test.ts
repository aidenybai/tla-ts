import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { CompiledSpec } from "../../src/compile";
import { check } from "../../src/parallel";
import { getLiveHostProcess } from "../../src/typescript/host-env";
import { compileJsTla } from "../../src/typescript/spec/api";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { getHostSystem } from "../../src/typescript/system";
import { DIST_CLI } from "./cli-harness";

const runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));

const VARIABLES = { ZED: "last", FOO: "foo", EMPTY: "", ALPHA: "first" };

const checkIn = async (source: string, environment: Record<string, string>) => {
  const compiled = compileToJsTla(source, "entry.mjs", runtime, {
    isModule: true,
    isEnvironmentLearned: true,
    system: {
      ...getHostSystem(),
      getProcess: () => ({ ...getLiveHostProcess(), env: Object.entries(environment) }),
    },
  });
  const codes: (string | undefined)[] = [];
  const recordCode = (spec: CompiledSpec): CompiledSpec => {
    codes.push(spec.loadModule("ProgramCode"));
    return {
      ...spec,
      learnKeys: async (keys) => recordCode((await spec.learnKeys?.(keys)) ?? spec),
    };
  };
  const result = await check({ ...recordCode(compiled), onPrint: () => {} });
  return {
    code: codes.at(-1),
    compiles: codes.length,
    status: result.status,
    message: result.failure?.message ?? "",
  };
};

const runInNode = (source: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-environment-"));
  writeFileSync(join(directory, "entry.mjs"), source);
  const status = spawnSync(process.execPath, [join(directory, "entry.mjs")], {
    env: VARIABLES,
  }).status;
  rmSync(directory, { recursive: true });
  return status;
};

const getSource = (setup: string, value: string, expected: string) =>
  `${setup}\nconst seen = String(${value});\nif (seen !== ${JSON.stringify(expected)}) throw new Error(seen);\n`;

const READ = 'const read = (name) => process.env[["F", name].join("")];';

const PROGRAMS: [string, string, string, string, number][] = [
  ["an alias", "const { env } = process;", "env.FOO", "foo", 1],
  ["a destructured variable", "const { FOO, NOPE } = process.env;", "[FOO, NOPE]", "foo,", 1],
  ["a string key", "", 'process.env["FOO"]', "foo", 1],
  ["an empty variable", "const { EMPTY } = process.env;", 'EMPTY === ""', "true", 1],
  ["a missing key", "const { env } = process;", '"NOPE" in env', "false", 1],
  ["its keys in order", "", "Object.keys(process.env)", "ZED,FOO,EMPTY,ALPHA", 1],
  ["its entries", "", "Object.entries(process.env)", "ZED,last,FOO,foo,EMPTY,,ALPHA,first", 1],
  ["a name that the program computes", READ, 'read("OO")', "foo", 2],
  ["a missing name that the program computes", READ, 'read("AR")', "undefined", 2],
  [
    "a name that depends on a missing one",
    READ,
    'read(read("AR") === undefined ? "OO" : "AD")',
    "foo",
    2,
  ],
];

const MODEL = `let count = 0;
let seen = "";
const read = (name) => process.env[["F", name].join("")];
export const step = () => {
  if (count >= 3) return;
  count++;
  if (count === 2) seen = [read("OO"), read("AR"), ...Object.getOwnPropertyNames(process.env)].join();
};
export const isUnread = () => seen !== "foo,,ZED,FOO,EMPTY,ALPHA";
export const isKnown = () => seen === "" || !isUnread();
`;

const checkModel = (args: string[]) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-environment-"));
  writeFileSync(join(directory, "model.mjs"), MODEL);
  const result = spawnSync(process.execPath, [DIST_CLI, ...args, "-workers", "1", "model.mjs"], {
    cwd: directory,
    encoding: "utf8",
    env: VARIABLES,
  });
  rmSync(directory, { recursive: true });
  return result;
};

describe("process.env", () => {
  it.each(PROGRAMS)("reads %s as Node does", async (_name, setup, value, expected, compiles) => {
    const source = getSource(setup, value, expected);
    expect(runInNode(source)).toBe(0);
    expect(await checkIn(source, VARIABLES)).toMatchObject({ status: "success", compiles });
  });

  it.each(PROGRAMS)("rejects another value of %s", async (_name, setup, value, expected) => {
    const outcome = await checkIn(getSource(setup, value, `${expected}!`), VARIABLES);
    expect(outcome.status).toBe("error");
    expect(outcome.message).toContain("the script threw an exception");
  });

  it.each(PROGRAMS.filter((program) => !program[0].startsWith("its ")))(
    "compiles a program that reads %s to the same code whatever else is set",
    async (_name, setup, value, expected) => {
      const source = getSource(setup, value, expected);
      const reordered = Object.fromEntries(Object.entries(VARIABLES).toReversed());
      const first = await checkIn(source, VARIABLES);
      const second = await checkIn(source, { OTHER: "unread-value", ...reordered });
      expect(second.code).toBe(first.code);
      expect(second.code).not.toContain("unread-value");
    },
  );

  it.each([
    ["a write", 'process.env.FOO = "bar";'],
    ["a write through an alias", 'const { env } = process; env.NEW = "bar";'],
    ["a delete", "delete process.env.FOO;"],
  ])("stops at %s", async (_name, source) => {
    expect((await checkIn(source, VARIABLES)).message).toContain(
      "tla-ts can't run the host's process.env",
    );
  });

  it.each([
    ["-lncheck", "final"],
    ["-simulate", "num=5", "-depth", "6"],
    ["-generate", "num=5", "-depth", "6"],
    ["-dfid", "5"],
    ["-coverage", "1"],
    ["-continue"],
  ])("reads the names that a step computes and lists under %s", (...args) => {
    const result = checkModel(args);
    expect(result.stdout).toContain("Invariant isUnread is violated");
    expect(result.stdout).not.toContain("Invariant isKnown is violated");
    expect(result.status).toBe(12);
  });

  it("reads a name that a step computes under a config that replaces the program's code", async () => {
    const compiled = compileJsTla(
      {
        source: `let path: string | undefined = "";
const first = () => process.env[["PA", "TH"].join("")];
const second = () => "second";
export const step = () => {
  if (path === "") path = first();
};
export const other = () => {
  if (path === "never") path = second();
};
export const isUnread = () => path === "";
export const isSet = () => path !== undefined;
`,
        fileName: "model.ts",
      },
      runtime,
      { isEnvironmentLearned: true },
    );
    const edited = compiled.config.replace("INVARIANT isUnread", "$&\nCONSTANT Code2 <- Code1");
    expect(edited).not.toBe(compiled.config);
    const result = await check({ ...compiled, config: edited, onPrint: () => {} });
    expect(result).toMatchObject({
      status: "invariant-violation",
      violation: { name: "isUnread" },
    });
  });
});
