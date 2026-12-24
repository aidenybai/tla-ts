import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import type { CompiledSpec } from "../../src/compile";
import { check } from "../../src/parallel";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { prepareRuntime } from "../../src/typescript/spec/prepare";

it.each([3, 4])(
  "learns the string of a Function that the source calls by another name in one recompile, for a total of %i",
  async (expected) => {
    const compiled = compileToJsTla(
      `const Constructor = Function;
const add = new Constructor("left", "right", "return left + right");
if (add(1, 2) !== ${expected}) throw new Error("total " + add(1, 2));`,
      "entry.ts",
      prepareRuntime(join(import.meta.dirname, "../../ecmascript")),
      { isModule: true },
    );
    let recompiles = 0;
    const countRecompiles = (spec: CompiledSpec): CompiledSpec => ({
      ...spec,
      learnKeys: async (keys) => {
        recompiles++;
        return countRecompiles((await spec.learnKeys?.(keys)) ?? spec);
      },
    });
    const result = await check({ ...countRecompiles(compiled), onPrint: () => {} });
    expect([result.status, recompiles]).toEqual([expected === 3 ? "success" : "error", 1]);
  },
);
