import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { parseConfig } from "../../src/config";
import { createCheckEnvironment } from "../../src/search";

describe("the order of a TypeScript model's startup definitions", () => {
  it("is the order of each module's context, also for the definitions it extends", async () => {
    const compiled = await compileTypeScriptFile(
      join(import.meta.dirname, "../fixtures/typescript/workers/grid.ts"),
    );
    const modules = createCheckEnvironment(parseConfig(compiled.config), compiled, () => {})
      .specification.startupModules;
    const direct = modules.flatMap((module) =>
      module.getOrderedDefinitions === undefined
        ? []
        : [
            {
              names: module.definitions.map((entry) => entry.definition.name),
              ordered: module
                .getOrderedDefinitions()
                .filter((entry) =>
                  module.definitions.some((other) => other.definition === entry.definition),
                )
                .map((entry) => entry.definition.name),
            },
          ],
    );
    expect(direct.map((module) => module.names)).toEqual(direct.map((module) => module.ordered));
    expect(direct.filter((module) => module.names.includes("ModelBase"))).toHaveLength(2);
    expect(modules.at(-1)?.getOrderedDefinitions).toBeDefined();
  });
});
