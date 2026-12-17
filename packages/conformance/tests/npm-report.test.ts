import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import type { checkNpmFile, NpmRepository } from "../scripts/npm-corpus";
import { getNpmConformanceOptions } from "../scripts/npm-options";
import { appendNpmResult, createNpmJournal, writeNpmReport } from "../scripts/npm-report";

const createResult = (file: string, stdout = "saved output") =>
  ({
    file,
    kind: "pass",
    exit: 0,
    signal: null,
    stdout,
    stderr: "",
    note: undefined,
  }) satisfies Awaited<ReturnType<typeof checkNpmFile>>;

describe("npm report journals", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-reports-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));
  const createFixture = (files: string[]) => {
    const directory = fileSystem.mkdtempSync(join(root, "report-"));
    const repository: NpmRepository = {
      packages: ["fixture", "another-fixture"],
      repository: "https://github.com/example/fixture.git",
      commit: "0".repeat(40),
      directory,
    };
    return {
      report: join(directory, "report.json"),
      journal: createNpmJournal(join(directory, "journal.jsonl"), repository, files),
    };
  };

  it("preserves the report schema and sorts results with Node's filename collation", () => {
    const fixture = createFixture(["z.js", "ä.js", "a.js"]);
    appendNpmResult(fixture.journal, createResult("z.js"));
    appendNpmResult(fixture.journal, createResult("ä.js"));
    appendNpmResult(fixture.journal, createResult("a.js"));
    const journal = fileSystem.readFileSync(fixture.journal.path, "utf8");
    writeNpmReport(fixture.report, fixture.journal);
    expect(JSON.parse(fileSystem.readFileSync(fixture.report, "utf8"))).toEqual({
      packages: ["fixture", "another-fixture"],
      repository: "https://github.com/example/fixture.git",
      commit: "0".repeat(40),
      totalFiles: 3,
      completedFiles: 3,
      results: [createResult("a.js"), createResult("ä.js"), createResult("z.js")],
    });
    expect(fileSystem.readFileSync(fixture.journal.path, "utf8")).toBe(journal);
  });

  it("copies multibyte output and escaped controls across buffer boundaries", () => {
    const fixture = createFixture(["ä😀.ts", "second.ts"]);
    const result = {
      ...createResult("ä😀.ts", '😀漢字\\"\n'.repeat(20_000)),
      stderr: "é\r\n\0\u2028",
      note: "保存した結果",
    };
    appendNpmResult(fixture.journal, result);
    appendNpmResult(fixture.journal, createResult("second.ts"));
    writeNpmReport(fixture.report, fixture.journal);
    const report = JSON.parse(fileSystem.readFileSync(fixture.report, "utf8"));
    expect(report.results).toContainEqual(result);
    expect(report.results).toContainEqual(createResult("second.ts"));
  });

  it("reads completed records from the journal rather than retained result objects", () => {
    const fixture = createFixture(["source.ts"]);
    const result = createResult("source.ts");
    appendNpmResult(fixture.journal, result);
    result.stdout = "changed after journaling";
    writeNpmReport(fixture.report, fixture.journal);
    expect(JSON.parse(fileSystem.readFileSync(fixture.report, "utf8")).results).toEqual([
      createResult("source.ts"),
    ]);
  });

  it("keeps incomplete records and ignores an uncommitted trailing journal fragment", () => {
    const fixture = createFixture(["checked.ts", "unfinished.ts"]);
    const result = {
      ...createResult("checked.ts"),
      kind: "incomplete",
      exit: null,
      note: "Exhaustive checking remains incomplete.",
    } satisfies Awaited<ReturnType<typeof checkNpmFile>>;
    appendNpmResult(fixture.journal, result);
    fileSystem.appendFileSync(fixture.journal.path, '{"file":"unfinished.ts"');
    const journal = fileSystem.readFileSync(fixture.journal.path, "utf8");
    writeNpmReport(fixture.report, fixture.journal);
    const report = JSON.parse(fileSystem.readFileSync(fixture.report, "utf8"));
    expect(report.totalFiles).toBe(2);
    expect(report.completedFiles).toBe(1);
    expect(report.results).toEqual([result]);
    expect(fileSystem.readFileSync(fixture.journal.path, "utf8")).toBe(journal);
  });

  it("leaves the published report intact if a journal record was truncated", () => {
    const fixture = createFixture(["source.ts"]);
    fileSystem.writeFileSync(fixture.report, '{"previous":true}\n');
    appendNpmResult(fixture.journal, createResult("source.ts"));
    fileSystem.truncateSync(
      fixture.journal.path,
      fileSystem.statSync(fixture.journal.path).size - 5,
    );
    expect(() => writeNpmReport(fixture.report, fixture.journal)).toThrow(TlaConfigError);
    expect(fileSystem.readFileSync(fixture.report, "utf8")).toBe('{"previous":true}\n');
    expect(fileSystem.existsSync(`${fixture.report}.tmp`)).toBe(false);
  });

  it("writes a valid empty result list before any file completes", () => {
    const fixture = createFixture(["source.ts"]);
    writeNpmReport(fixture.report, fixture.journal);
    const report = JSON.parse(fileSystem.readFileSync(fixture.report, "utf8"));
    expect(report.totalFiles).toBe(1);
    expect(report.completedFiles).toBe(0);
    expect(report.results).toEqual([]);
  });
});

describe("npm conformance arguments", () => {
  it("keeps the existing default output directory", () => {
    expect(getNpmConformanceOptions([])).toEqual({
      package: undefined,
      output: join(import.meta.dirname, "../.results/npm"),
    });
  });

  it("accepts a package and an absolute output directory in either order", () => {
    const output = join(tmpdir(), "npm-batch-fixture");
    expect(getNpmConformanceOptions(["--package", "lru-cache", "--output", output])).toEqual({
      package: "lru-cache",
      output,
    });
    expect(getNpmConformanceOptions(["--output", output, "--package", "lru-cache"])).toEqual({
      package: "lru-cache",
      output,
    });
  });

  it("keeps relative output paths relative to the caller", () => {
    expect(getNpmConformanceOptions(["--output", "results/batch"])).toEqual({
      package: undefined,
      output: "results/batch",
    });
  });

  it.each([
    ["--package"],
    ["--output"],
    ["--output", ""],
    ["--package", ""],
    ["--output", "--package"],
    ["--unknown", "value"],
    ["results/batch"],
    ["--package", "lru-cache", "--package", "immer"],
    ["--output", "first", "--output", "second"],
    ["--output=results"],
  ])("rejects invalid arguments %j", (...args) => {
    expect(() => getNpmConformanceOptions(args)).toThrow(TlaConfigError);
  });
});
