import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { createVitest } from "vite-plus/test/node";

const PACKAGE = join(import.meta.dirname, "../..");
const directory = realpathSync(mkdtempSync(join(tmpdir(), "tla-ts-test-build-id-")));

const environment = process.env;

afterEach(() => {
  process.env = environment;
  rmSync(directory, { recursive: true, force: true });
});

const saveUnit = async () => {
  const vitest = await createVitest({
    config: join(directory, "vite.config.ts"),
    root: directory,
    watch: false,
  });
  try {
    const project = vitest.projects[0];
    const buildId = await project.import<typeof import("../../scripts/build-id")>(
      join(directory, "scripts/build-id.ts"),
    );
    const moduleUnit = await project.import<typeof import("../../src/typescript/spec/module-unit")>(
      join(directory, "src/typescript/spec/module-unit.ts"),
    );
    moduleUnit.saveCachedDomTablesJson("tables", "{}");
    return buildId.getBuildId();
  } finally {
    await vitest.close();
  }
};

it("gives module-unit.ts a new build id when another source file changes", async () => {
  for (const name of ["package.json", "vite.config.ts", "scripts/build-id.ts", "src"]) {
    cpSync(join(PACKAGE, name), join(directory, name), { recursive: true });
  }
  mkdirSync(join(directory, "ecmascript"));
  mkdirSync(join(directory, "node_modules"));
  symlinkSync(join(PACKAGE, "node_modules/vite-plus"), join(directory, "node_modules/vite-plus"));
  const units = join(directory, "units");
  process.env = { ...environment, TLA_TS_MODULE_UNITS: "1", TLA_TS_UNIT_DIR: units };

  const firstId = await saveUnit();
  expect(await saveUnit()).toBe(firstId);
  appendFileSync(join(directory, "src/errors.ts"), "\nexport const isChanged = true;\n");
  const secondId = await saveUnit();
  expect(secondId).not.toBe(firstId);

  const [format] = readdirSync(units);
  expect(readdirSync(join(units, format)).toSorted()).toEqual([firstId, secondId].toSorted());
});
