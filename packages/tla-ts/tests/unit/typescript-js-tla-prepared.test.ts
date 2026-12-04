import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { getJsTlaTextsHash } from "../../src/typescript/spec/library";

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

describe("tell the texts the build prepared the runtime for from others", () => {
  const copyTexts = () => {
    const copy = mkdtempSync(join(tmpdir(), "tla-ts-texts-"));
    copies.push(copy);
    cpSync(join(PACKAGE, "ecmascript"), copy, { recursive: true });
    return copy;
  };

  it("gives the same texts the same hash", () => {
    expect(getJsTlaTextsHash(copyTexts())).toBe(getJsTlaTextsHash(join(PACKAGE, "ecmascript")));
  });

  it("gives a changed part another hash", () => {
    const copy = copyTexts();
    const hash = getJsTlaTextsHash(copy);
    const part = readdirSync(join(copy, "parts")).filter((name) => name.endsWith(".tla"))[0];
    appendFileSync(join(copy, "parts", part), "\n");
    expect(getJsTlaTextsHash(copy)).not.toBe(hash);
  });

  it("gives text that moves from one module to the next another hash", () => {
    const copy = copyTexts();
    const hash = getJsTlaTextsHash(copy);
    const number = readFileSync(join(copy, "ESNumber.tla"), "utf8");
    writeFileSync(join(copy, "ESNumber.tla"), number.slice(0, -1));
    writeFileSync(
      join(copy, "ESBigNat.tla"),
      `${number.slice(-1)}${readFileSync(join(copy, "ESBigNat.tla"), "utf8")}`,
    );
    expect(getJsTlaTextsHash(copy)).not.toBe(hash);
  });
});
