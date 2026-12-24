import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { checkNpmFile } from "../scripts/npm-corpus";

const DIRECTORY = join(import.meta.dirname, "npm-packages");

describe.concurrent("npm packages", () => {
  it.each([
    ["date-fns-months.ts", 10],
    ["immer-patches.ts", 42],
    ["lodash-camel-case.ts", 5],
    ["lodash-merge.ts", 34],
    ["lodash-sets.ts", 150],
    ["zod-parse.ts", 18],
    ["zustand-store.ts", 68],
  ])("checks every state of %s", async (file, states) => {
    const result = await checkNpmFile(DIRECTORY, file);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.stdout).toContain(` ${states} distinct states found, 0 states left on queue.`);
    expect(result.exit).toBe(0);
  });

  it.each([
    ["date-fns-round-trip.ts", ["setDay(31)"], "doesSubtractingUndoAdding"],
    ["lodash-union-objects.ts", ["addUser(1)", "addUser(1)"], "isEveryUserUnique"],
    ["zod-coerce-boolean.ts", ['readFlag("false")'], "isEnabledOnlyByTrue"],
    ["zustand-nested-state.ts", ['setColor("red")'], "isSizeKept"],
  ])("finds the steps that break %s, as Node does", async (file, steps, invariant) => {
    const result = await checkNpmFile(DIRECTORY, file);
    expect(result.stdout).toContain(`Error: Invariant ${invariant} is violated.`);
    expect(
      [...result.stdout.matchAll(/^State \d+: <(.*\)) line /gm)].map((step) => step[1]),
    ).toEqual(steps);
    const replay = [
      `import * as model from "./${file}";`,
      `console.log(model.${invariant}());`,
      ...steps.map((step) => `model.${step};`),
      `console.log(model.${invariant}());`,
    ].join("\n");
    expect(
      execFileSync(process.execPath, ["--input-type=module", "--eval", replay], {
        cwd: DIRECTORY,
        encoding: "utf8",
      }),
    ).toBe("true\nfalse\n");
  });

  it("rejects a check that freezes the state it reads, as Immer's applyPatches does", async () => {
    const result = await checkNpmFile(DIRECTORY, "immer-unfrozen-base.ts");
    expect(result.stdout).toContain(
      "tla-ts can't check isEmptyPatchHarmless as a function that changes nothing: its call changes the program's state",
    );
    expect(
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { applyPatches, enablePatches } from "immer"; enablePatches(); const base = { items: [1] }; applyPatches(base, []); console.log(Object.isFrozen(base.items));',
        ],
        { cwd: DIRECTORY, encoding: "utf8" },
      ),
    ).toBe("true\n");
  });
});
