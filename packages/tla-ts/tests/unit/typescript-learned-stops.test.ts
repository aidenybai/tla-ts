import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import type { CheckOptions } from "../../src/check";
import { type Natives, natives } from "../../src/js-tla-native";
import { check } from "../../src/parallel";
import { applyFunction } from "../../src/values";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-learned-stops-"));

afterAll(() => rmSync(directory, { recursive: true }));

const checkModel = async (name: string, source: string, isLowerable = true) => {
  const path = join(directory, `${name}.ts`);
  writeFileSync(path, source);
  const goals: unknown[] = [];
  const calls = [0];
  const recordGoals = (learnKeys: CheckOptions["learnKeys"]): CheckOptions["learnKeys"] =>
    learnKeys &&
    (async (keys) => {
      goals.push(...keys.map((key) => key && applyFunction(key, "goal")));
      const learned = await learnKeys(keys);
      calls.push(0);
      return { ...learned, learnKeys: recordGoals(learned.learnKeys) };
    });
  const countedNatives: Natives = {
    ...natives,
    getOverrides: (...args) =>
      natives.getOverrides(...args)?.map((builtin) =>
        builtin.name === "ActionCall"
          ? {
              ...builtin,
              evaluate: (...values) => {
                calls[calls.length - 1]++;
                return builtin.evaluate(...values);
              },
            }
          : builtin,
      ),
  };
  const compiled = await compileTypeScriptFile(path, { isLowerable });
  const result = await check({
    ...compiled,
    learnKeys: recordGoals(compiled.learnKeys),
    natives: countedNatives,
    onPrint: () => {},
  });
  return { goals, firstCalls: calls[0], message: result.failure?.message, result };
};

describe("a model that stops at a Node library", () => {
  it("runs the step once before it compiles again", async () => {
    const checked = await checkModel(
      "step",
      `import { inspect } from "node:util";
let text = "";
export const start = () => { text = inspect({ value: 1 }); };
export const isRight = () => text === "" || text === "{ value: 1 }";
`,
    );
    expect(checked).toMatchObject({
      goals: ["util"],
      firstCalls: 1,
      result: { status: "success", distinctStates: 2 },
    });
  });

  it("runs the step once where an invariant stops in the state it leads to", async () => {
    const checked = await checkModel(
      "invariant",
      `import { inspect } from "node:util";
let count = 0;
export const add = () => { count = 1; };
export const isRight = () => count === 0 || inspect(count) === "1";
`,
      false,
    );
    expect(checked).toMatchObject({
      goals: ["util"],
      firstCalls: 3,
      result: { status: "success", distinctStates: 2 },
    });
  });

  it("learns each library once", async () => {
    const checked = await checkModel(
      "each",
      `import { inspect } from "node:util";
import { createHash } from "node:crypto";
let text = "";
export const start = () => { text = inspect(createHash("md5").update("a").digest("hex")); };
export const isRight = () => text !== "a";
`,
      false,
    );
    expect(checked).toMatchObject({
      goals: ["crypto", "util"],
      result: { status: "success", distinctStates: 2 },
    });
  });

  it("compiles nothing for a program's own error with the words of a stop", async () => {
    const checked = await checkModel(
      "words",
      `let count = 0;
export const add = () => {
  if (count === 1) throw new Error("tla-ts can't run Node's util.inspect, which it doesn't model yet");
  count++;
};
export const isRight = () => count < 2;
`,
    );
    expect(checked.goals).toEqual([]);
  });

  it("stops by name where the library doesn't have the function", async () => {
    const checked = await checkModel(
      "missing",
      `import { getSystemErrorName, inspect } from "node:util";
let text = "";
export const start = () => { text = inspect(1) + getSystemErrorName(-2); };
export const isRight = () => text !== "a";
`,
    );
    expect(checked).toMatchObject({
      goals: ["util"],
      message: expect.stringContaining("tla-ts can't run Node's util.getSystemErrorName"),
    });
  });
});
