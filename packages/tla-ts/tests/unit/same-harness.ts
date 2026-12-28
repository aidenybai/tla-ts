import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vite-plus/test";
import { compareFunctions } from "../../src/typescript/same/compare-functions";
import { DESCRIBE_SOURCE } from "../../src/typescript/same/replay";

interface ObservedModule {
  observed: string[][][];
}

const isObservedModule = (value: unknown): value is ObservedModule =>
  typeof value === "object" && value !== null && "observed" in value;

export const observeInNode = async (source: string, names: string[], given: string[]) => {
  const calls = given.map(
    (list) => `[${names.map((name) => `observe(${name}, [${list}], ["0", "1", "2"])`).join(", ")}]`,
  );
  const text = `${source}\n${DESCRIBE_SOURCE}\nexport const observed = [${calls.join(", ")}];`;
  const loaded: unknown = await import(
    `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(text))}`
  );
  if (!isObservedModule(loaded)) throw new TypeError("The module exports nothing observed");
  return loaded.observed;
};

export const createSameHarness = () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-same-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  let files = 0;
  const write = (source: string, name = `file-${files++}.ts`) => {
    const path = join(directory, name);
    writeFileSync(path, source);
    return path;
  };
  return {
    directory,
    write,
    compare: (source: string, left: string, right: string) => {
      const path = write(source);
      return compareFunctions(
        { path, name: left, label: left },
        { path, name: right, label: right },
      );
    },
  };
};
