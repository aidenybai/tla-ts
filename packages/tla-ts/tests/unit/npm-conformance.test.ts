import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, assert, describe, expect, it } from "vite-plus/test";
import { NPM_STUDIES } from "../../../conformance/npm-studies";
import { checkNpmFile } from "../../../conformance/scripts/npm-corpus";
import { fileSystem } from "../../src/file-system";

describe("npm source file checking", () => {
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-check-"));
  afterAll(() => fileSystem.rmSync(directory, { recursive: true, force: true }));
  fileSystem.writeFileSync(join(directory, "package.json"), '{"type":"module"}');

  it("passes an explored model", async () => {
    fileSystem.writeFileSync(
      join(directory, "passing.ts"),
      "let count = 0;\nexport const step = () => { if (count < 2) count++; };\nexport const isBounded = () => count <= 2;\nexport const finish = () => { if (count === 2) process.exit(); };\n",
    );
    const result = await checkNpmFile(directory, "passing.ts");
    expect(result.kind).toBe("pass");
    expect(result.exit).toBe(0);
    expect(result.stdout).toContain("3 distinct states found");
  });

  it("reports a counterexample as a failure", async () => {
    fileSystem.writeFileSync(
      join(directory, "failing.ts"),
      "let count = 0;\nexport const step = () => { if (count < 2) count++; };\nexport const isBounded = () => count < 2;\n",
    );
    const result = await checkNpmFile(directory, "failing.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("isBounded is violated");
  });

  it("rejects an empty conversion after the point model runs", async () => {
    const study = NPM_STUDIES.find((entry) => entry.slug === "js-quantities-point-pint-base-cache");
    assert.isDefined(study);
    fileSystem.writeFileSync(join(directory, "point.ts"), study.model);
    fileSystem.writeFileSync(
      join(directory, "module.js"),
      'export default () => ({ toBase: () => "" });\n',
    );

    const result = await checkNpmFile(directory, "point.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant pointStaysLength is violated");
    expect(result.stdout).toContain("State 2: <checkPoint");
  });

  it("rejects an incomplete sorted copy even when the remaining items are in order", async () => {
    const study = NPM_STUDIES.find(
      (entry) => entry.slug === "alphanum-sort-trailing-space-compares-equal",
    );
    assert.isDefined(study);
    const source = join(directory, "package", "lib");
    fileSystem.mkdirSync(source, { recursive: true });
    fileSystem.writeFileSync(join(directory, "sort.ts"), study.model);
    fileSystem.writeFileSync(
      join(source, "index.js"),
      "export default (items) => [items[1], items[0]];\n",
    );

    const result = await checkNpmFile(directory, "sort.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant resultIsSorted is violated");
    expect(result.stdout).toContain("State 2: <sortWithTrailingSpace");
  });

  it("rejects equal but incorrect byte counts", async () => {
    const study = NPM_STUDIES.find((entry) => entry.slug === "filesize-parser-gigabit-constant");
    assert.isDefined(study);
    fileSystem.mkdirSync(join(directory, "package"), { recursive: true });
    fileSystem.writeFileSync(join(directory, "filesize-parser.ts"), study.model);
    fileSystem.writeFileSync(join(directory, "package", "index.js"), "export default () => 0;\n");

    const result = await checkNpmFile(directory, "filesize-parser.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant eightBitsMakeOneByte is violated");
    expect(result.stdout).toContain("State 2: <checkGigabit");
  });

  it("rejects a move that leaves the document unchanged", async () => {
    const study = NPM_STUDIES.find(
      (entry) => entry.slug === "immutable-json-patch-revert-move-child-to-parent-nests-document",
    );
    assert.isDefined(study);
    fileSystem.mkdirSync(join(directory, "package"), { recursive: true });
    fileSystem.writeFileSync(join(directory, "immutable-json-patch.ts"), study.model);
    fileSystem.writeFileSync(
      join(directory, "module.js"),
      "export const immutableJSONPatch = (document) => document; export const revertJSONPatch = () => [];\n",
    );

    const result = await checkNpmFile(directory, "immutable-json-patch.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant revertRestoresDocument is violated");
    expect(result.stdout).toContain("State 2: <revertMoveToParent");
  });

  it("rejects a byte label that drops the zero inside the fraction", async () => {
    const study = NPM_STUDIES.find((entry) => entry.name === "bytes");
    assert.isDefined(study);
    fileSystem.writeFileSync(join(directory, "bytes.ts"), study.model);
    fileSystem.mkdirSync(join(directory, "package"), { recursive: true });
    fileSystem.writeFileSync(
      join(directory, "package/index.js"),
      'export default { format: size => size === 1024 ? "1KB" : "1.1KB" };\n',
    );

    const result = await checkNpmFile(directory, "bytes.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant trimsZeros is violated");
  });

  it("rejects a month left as ISO text instead of a Date", async () => {
    const study = NPM_STUDIES.find((entry) => entry.slug === "d3-dsv-auto-type-invalid-date");
    assert.isDefined(study);
    fileSystem.writeFileSync(join(directory, "d3-dsv-auto-type-invalid-date.ts"), study.model);
    fileSystem.mkdirSync(join(directory, "package/src"), { recursive: true });
    fileSystem.writeFileSync(
      join(directory, "package/src/autoType.js"),
      'export default row => row.season === "2019-12" ? { season: "2019-12-01T00:00:00.000Z" } : row;\n',
    );

    const result = await checkNpmFile(directory, "d3-dsv-auto-type-invalid-date.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant seasonIsNotInvalidDate is violated");
  });

  it("rejects an invalid radius even when the first leaf has a position", async () => {
    const study = NPM_STUDIES.find((entry) => entry.slug === "d3-hierarchy-pack-zero-values");
    assert.isDefined(study);
    fileSystem.writeFileSync(join(directory, "d3-hierarchy-pack-zero-values.ts"), study.model);
    fileSystem.mkdirSync(join(directory, "package/src"), { recursive: true });
    fileSystem.writeFileSync(
      join(directory, "package/src/index.js"),
      "export const hierarchy = root => ({ sum: () => root }); export const pack = () => ({ size: () => root => { root.children[0].x = 100; root.children[0].r = NaN; } });\n",
    );

    const result = await checkNpmFile(directory, "d3-hierarchy-pack-zero-values.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant leafHasPosition is violated");
  });

  it("rejects a Kannada duration that prints days in place of weeks", async () => {
    const study = NPM_STUDIES.find((entry) => entry.slug === "date-fns-kannada-weeks");
    assert.isDefined(study);
    fileSystem.writeFileSync(join(directory, "date-fns-kannada-weeks.ts"), study.model);
    fileSystem.mkdirSync(join(directory, "package/pkgs/core/src/formatDuration"), {
      recursive: true,
    });
    fileSystem.writeFileSync(
      join(directory, "package/pkgs/core/src/formatDuration/index.ts"),
      'export const formatDuration = () => "3 \u0ca6\u0cbf\u0ca8\u0c97\u0cb3\u0cc1";\n',
    );
    fileSystem.mkdirSync(join(directory, "package/pkgs/core/src/locale/kn"), { recursive: true });
    fileSystem.writeFileSync(
      join(directory, "package/pkgs/core/src/locale/kn/index.ts"),
      "export const kn = {};\n",
    );

    const result = await checkNpmFile(directory, "date-fns-kannada-weeks.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant rendersWeeks is violated");
  });

  it("rejects an empty label that fits the width limit", async () => {
    const study = NPM_STUDIES.find((entry) => entry.slug === "mathjs-truncate-short-label");
    assert.isDefined(study);
    fileSystem.writeFileSync(join(directory, "mathjs-truncate-short-label.ts"), study.model);
    fileSystem.writeFileSync(
      join(directory, "module.js"),
      'export const format = value => value === 99 ? "99" : "";\n',
    );

    const result = await checkNpmFile(directory, "mathjs-truncate-short-label.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("Invariant fitsCounter is violated");
  });

  it("does not pass a file whose exports the checker cannot call", async () => {
    fileSystem.writeFileSync(join(directory, "uncalled.ts"), "export default class Queue {}\n");
    const result = await checkNpmFile(directory, "uncalled.ts");
    expect(result.kind).toBe("incomplete");
    expect(result.stdout).toContain("can't check any export");
  });

  it("does not pass when only some exports are checked", async () => {
    fileSystem.writeFileSync(
      join(directory, "partial.ts"),
      "export const getValue = () => 1;\nexport const keepValue = (value: never) => value;\n",
    );
    const result = await checkNpmFile(directory, "partial.ts");
    expect(result.exit).toBe(0);
    expect(result.kind).toBe("incomplete");
  });

  it("records missing test dependencies as setup failures", async () => {
    fileSystem.writeFileSync(
      join(directory, "missing.ts"),
      'import "tla-ts-missing-npm-test-dependency";\n',
    );
    const result = await checkNpmFile(directory, "missing.ts");
    expect(result.kind).toBe("setup-failure");
    expect(result.note).toContain("ERR_MODULE_NOT_FOUND");
  });

  it.each([
    ["missing-config-file", "./missing.json", "Cannot read file"],
    ["missing-config-package", "tla-ts-missing-upstream-tsconfig", "not found"],
  ])("records %s as a setup failure", async (name, specifier, diagnostic) => {
    const project = join(directory, name);
    fileSystem.mkdirSync(project);
    fileSystem.writeFileSync(
      join(project, "tsconfig.json"),
      JSON.stringify({ extends: specifier }),
    );
    fileSystem.writeFileSync(join(project, "main.tsx"), "const value = 1;\n");
    const result = await checkNpmFile(project, "main.tsx");
    expect(result.kind).toBe("setup-failure");
    expect(result.note).toContain(diagnostic);
    expect(result.note).toContain(specifier.replace("./", ""));
  });

  it("records an unsupported directory import as a setup failure", async () => {
    const project = join(directory, "directory-import");
    fileSystem.mkdirSync(project);
    fileSystem.writeFileSync(join(project, "index.js"), "export const value = 1;\n");
    fileSystem.writeFileSync(join(project, "main.mjs"), 'import "./";\n');
    const result = await checkNpmFile(project, "main.mjs");
    expect(result.kind).toBe("setup-failure");
    expect(result.stderr).toContain("ERR_UNSUPPORTED_DIR_IMPORT");
  });

  it("reports an exported call that throws instead of dropping the input", async () => {
    fileSystem.writeFileSync(
      join(directory, "throwing.ts"),
      'export const getValue = (value: 0 | 1) => { if (value === 1) throw new Error("input"); return value; };\n',
    );
    const result = await checkNpmFile(directory, "throwing.ts");
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("getValue throws: input");
  });
});
