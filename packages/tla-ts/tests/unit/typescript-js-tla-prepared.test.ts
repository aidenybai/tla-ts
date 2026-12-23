import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { getRuntimeNote } from "../../src/typescript/spec/prepare";

const PACKAGE = join(import.meta.dirname, "../..");

const copies: string[] = [];

afterAll(() => {
  for (const copy of copies) rmSync(copy, { recursive: true, force: true });
});

const copyPackage = (change: (prepared: Record<string, unknown>) => Record<string, unknown>) => {
  const copy = mkdtempSync(join(tmpdir(), "tla-ts-prepared-"));
  copies.push(copy);
  cpSync(join(PACKAGE, "dist"), join(copy, "dist"), { recursive: true });
  cpSync(join(PACKAGE, "package.json"), join(copy, "package.json"));
  symlinkSync(join(PACKAGE, "ecmascript"), join(copy, "ecmascript"));
  symlinkSync(join(PACKAGE, "node_modules"), join(copy, "node_modules"));
  const path = join(copy, "dist/js-tla-runtime.json");
  writeFileSync(path, JSON.stringify(change(JSON.parse(readFileSync(path, "utf8")))));
  return copy;
};

const compileIn = (directory: string, environment: Record<string, string> = {}) => {
  const script = join(mkdtempSync(join(tmpdir(), "tla-ts-prepared-")), "compile.mjs");
  copies.push(dirname(script));
  writeFileSync(
    script,
    `import { compile } from ${JSON.stringify(join(directory, "dist/index.js"))};
const spec = await compile({ source: "if ([1, 2].map((x) => x + 1)[0] !== 2) throw new Error();", fileName: "main.js" });
const view = spec.preparedModules.find((prepared) => prepared.name === "ESRuntime");
process.stdout.write(JSON.stringify(view.module.definitions.map((definition) => definition.name)));`,
  );
  return spawnSync(process.execPath, ["--stack-size=4000", script], {
    encoding: "utf8",
    env: { ...process.env, ...environment },
    maxBuffer: 1 << 28,
  });
};

const getView = (directory: string, environment?: Record<string, string>): string[] => {
  const run = compileIn(directory, environment);
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout);
};

const isUngated = (prepared: Record<string, unknown>) => ({ ...prepared, gates: [] });

describe("read the runtime that the build prepared", () => {
  const view = getView(PACKAGE);

  it("reads the build's runtime", () => {
    expect(getView(copyPackage(isUngated)).length).toBeGreaterThan(view.length);
  });

  it("keeps the same values and facts on lookup and iteration", () => {
    const run = spawnSync(process.execPath, ["--input-type=module"], {
      cwd: PACKAGE,
      encoding: "utf8",
      input: `import assert from "node:assert/strict";
import { compile } from "./dist/index.js";
const spec = await compile({ source: "Number.NaN;", fileName: "main.js" });
const numbers = spec.preparedModules.find((prepared) => prepared.name === "ESNumber");
const definition = numbers.module.definitions.find((entry) => entry.name === "NaN");
assert([...numbers.values.keys()].includes(definition));
assert([...numbers.values.values()].includes(numbers.values.get(definition)));
assert([...numbers.facts.keys()].includes(definition.name));
assert([...numbers.facts.values()].includes(numbers.facts.get(definition.name)));`,
    });
    expect(run.status, run.stderr).toBe(0);
  });
  it("gives the runtime that preparing it gives", () => {
    expect(getView(copyPackage((prepared) => ({ ...prepared, textsHash: "0" })))).toEqual(view);
  });

  it("prepares the runtime where the build prepared it for other texts", () => {
    expect(
      getView(copyPackage((prepared) => ({ ...isUngated(prepared), textsHash: "0" }))),
    ).toEqual(view);
  });

  it("prepares the runtime where the build prepared it for another realm", () => {
    expect(
      getView(copyPackage((prepared) => ({ ...isUngated(prepared), realmKey: "[]" }))),
    ).toEqual(view);
  });
});

describe("compile a program that names a time zone through require()", () => {
  const getStatus = (source: string) => {
    const run = spawnSync(process.execPath, ["--stack-size=4000", "--input-type=commonjs"], {
      cwd: PACKAGE,
      encoding: "utf8",
      input: `const tla = require("./dist/index.cjs");
tla.compile({ source: ${JSON.stringify(source)}, fileName: "main.js" })
  .then((spec) => tla.check({ ...spec, workers: 1 }))
  .then((result) => process.stdout.write(result.status));`,
    });
    expect(run.status, run.stderr).toBe(0);
    return run.stdout;
  };

  it.each([
    ["12/31/1969, 7:00:00 PM", "success"],
    ["12/31/1969, 8:00:00 PM", "error"],
  ])("checks toLocaleString against %s", (expected, status) => {
    expect(
      getStatus(
        `if (new Date(0).toLocaleString("en-US", { timeZone: "America/New_York" }) !== ${JSON.stringify(expected)}) throw new Error();`,
      ),
    ).toBe(status);
  });

  it.each([
    [19, "success"],
    [18, "error"],
  ])("checks the hour of a Temporal.ZonedDateTime against %i", (expected, status) => {
    expect(
      getStatus(
        `if (Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO("America/New_York").hour !== ${expected}) throw new Error();`,
      ),
    ).toBe(status);
  });
});

describe("check the build's runtime against the one prepared at run time", () => {
  const DIFFERENTIAL = { TLA_TS_RUNTIME_DIFFERENTIAL: "1" };

  it("accepts the build's runtime", () => {
    expect(getView(PACKAGE, DIFFERENTIAL)).toEqual(getView(PACKAGE));
  });

  it("rejects a runtime that the build prepared otherwise", () => {
    const run = compileIn(copyPackage(isUngated), DIFFERENTIAL);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(
      "the runtime that the build prepared differs in its gates from the one prepared at run time",
    );
  });
});

describe("note a runtime that Node prepares at run time", () => {
  const realmKey = String(
    JSON.parse(readFileSync(join(PACKAGE, "dist/js-tla-runtime.json"), "utf8")).realmKey,
  );
  const getNote = (version: string) =>
    `tla-ts prepares JS.tla for this Node's realm on Node ${version}, which takes several seconds; the prebuilt runtime holds another realm`;

  it("notes the runtime that Node prepares for a realm the build didn't record", () => {
    expect(getRuntimeNote("24.22.1", realmKey, "[]")).toBe(getNote("24.22.1"));
  });

  it("notes the runtime that Node 26 prepares for a realm the build didn't record", () => {
    expect(getRuntimeNote("26.13.1", realmKey, "[]")).toBe(getNote("26.13.1"));
  });

  it("notes nothing where the realm is the one the build recorded", () => {
    expect(getRuntimeNote("24.22.1", realmKey, realmKey)).toBeUndefined();
  });

  it("prints the note once where the CLI prepares the runtime for another realm", () => {
    const copy = copyPackage((prepared) => ({ ...prepared, realmKey: "[]" }));
    writeFileSync(join(copy, "main.js"), "console.log(1);\n");
    const run = spawnSync(process.execPath, [join(copy, "dist/cli.js"), "main.js"], {
      cwd: copy,
      encoding: "utf8",
    });
    expect([run.status, run.stderr]).toEqual([0, `${getNote(process.versions.node)}\n`]);
  });
});
