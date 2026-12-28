import { cpSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vite-plus/test";
import { createCliHarness } from "./cli-harness";

interface Edit {
  file: string;
  from: string;
  to: string;
}

export const createContractRunner = () => {
  const harness = createCliHarness();
  const contracts = realpathSync(join(harness.fixtures, "contracts"));
  let runCount = 0;
  return (name: string, edits: readonly Edit[] = []) => {
    runCount += 1;
    const directory = join(contracts, `run-${runCount}`);
    mkdirSync(directory);
    for (const file of [`${name}.ts`, `${name}.tla.ts`]) {
      cpSync(join(contracts, file), join(directory, file));
    }
    for (const edit of edits) {
      const path = join(directory, edit.file);
      const text = readFileSync(path, "utf8");
      expect(text).toContain(edit.from);
      writeFileSync(path, text.replace(edit.from, edit.to));
    }
    const result = harness.runCliWith(directory, [`${name}.tla.ts`]);
    return `${result.stdout}${result.stderr}exit ${result.status}`.replaceAll(`${directory}/`, "");
  };
};
