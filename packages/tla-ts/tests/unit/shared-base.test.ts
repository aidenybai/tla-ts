import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import {
  compileSharedFiles,
  compileSharedProgram,
  type CompiledInput,
} from "../../src/cli/typescript";
import type { CheckOptions } from "../../src/check";
import { TlaError } from "../../src/errors";
import { check } from "../../src/parallel";
import type { CheckBase, CliSettings } from "../../src/search";

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true });
});

const writeModules = () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-shared-"));
  directories.push(directory);
  const files = {
    "package.json": '{"type":"module"}',
    "counter.ts":
      "export const state = { count: 0 };\nexport const bump = () => {\n  state.count += 1;\n  return state.count;\n};\n",
    "first.ts":
      'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const isFirst = () => seen === 1;\n',
    "second.ts":
      'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const isSecond = () => seen === 2;\n',
    "late.ts":
      'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const isFirst = () => seen === 1;\n',
    "counted.ts":
      'import { state } from "./counter.ts";\nexport const read = () => state.count;\nexport const reset = (count: 0 | 1) => {\n  state.count = count;\n};\n',
    "second.mjs": 'const second = await import("./second.ts");\nconsole.log(second.isSecond());\n',
    "late.mjs": 'const late = await import("./late.ts");\nconsole.log(late.isFirst());\n',
  };
  for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
  return directory;
};

const checkInput = (input: CompiledInput, base?: CheckBase) => {
  const options: CheckOptions & CliSettings = {
    source: input.source,
    config: input.config,
    loadModule: input.loadModule,
    preparedModules: input.preparedModules,
    seed: 1n,
    base,
    rankedStrings: base && input.strings,
  };
  return check(options).catch((error: unknown) =>
    error instanceof TlaError ? error.message : Promise.reject(error),
  );
};

const getBaseState = (base: CheckBase) => {
  const environment = base.environment;
  return {
    definitions: [...environment.link.definitions.keys()],
    linkOrder: environment.link.linkOrder.map((linked) => linked.module.name),
    copyCount: environment.link.copyCount,
    rows: [...environment.facts.rows],
    effects: [...environment.facts.effects],
    ids: environment.facts.ids.size,
    startupValues: [...environment.startupValues],
    strings: [...base.strings],
    contexts: [...base.contexts.tables].map((entry) => [entry[0], entry[1].inserted.length]),
    starts: [...base.contexts.starts].map((entry) => [
      entry[0],
      entry[1].table.inserted.length,
      entry[1].table.enumerate().map((item) => item.key),
    ]),
  };
};

describe("checks of the files of a group from its base", () => {
  it("check each file as its spec checks without the base, as Node runs each file alone, and leave the base as it was", async () => {
    const directory = writeModules();
    expect(
      ["second.mjs", "late.mjs"].map(
        (file) => spawnSync(process.execPath, [file], { cwd: directory, encoding: "utf8" }).stdout,
      ),
    ).toEqual(["false\n", "true\n"]);
    const program = await compileSharedProgram(
      ["first.ts", "second.ts", "late.ts", "counted.ts"].map((file) => join(directory, file)),
      { budget: Infinity },
    );
    if (program.kind !== "compiled") throw new Error("the files share no program");
    const inputs = await compileSharedFiles(program, {
      maxSetSize: undefined,
      seed: undefined,
      fingerprintPolynomial: undefined,
      version: "master",
    });
    const base = inputs[0]?.base;
    if (base === undefined) throw new Error("the files share no base");
    expect(inputs.map((input) => input?.base === base)).toEqual([true, true, true, true]);
    const before = getBaseState(base);
    const results = [];
    for (const input of inputs) {
      if (input === undefined) throw new Error("a file has no spec");
      const shared = await checkInput(input, base);
      expect(shared).toEqual(await checkInput(input));
      results.push(
        typeof shared === "string"
          ? shared
          : [shared.status, shared.violation?.name, shared.violation?.trace.length],
      );
    }
    expect(results).toEqual([
      ["success", undefined, undefined],
      ["invariant-violation", "isSecond", 1],
      ["success", undefined, undefined],
      ["success", undefined, undefined],
    ]);
    expect(getBaseState(base)).toEqual(before);
  });
});
