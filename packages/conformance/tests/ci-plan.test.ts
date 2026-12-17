import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { fileSystem } from "../../tla-ts/src/file-system";

describe("npm CI plans", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-ci-plan-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));

  const getPlan = (paths: string[]) => {
    const directory = fileSystem.mkdtempSync(join(root, "repository-"));
    const runGit = (args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
        cwd: directory,
        encoding: "utf8",
      });
    runGit(["init", "--quiet"]);
    runGit(["commit", "--allow-empty", "--quiet", "-m", "base"]);
    const base = runGit(["rev-parse", "HEAD"]).trim();
    for (const path of paths) {
      fileSystem.mkdirSync(dirname(join(directory, path)), { recursive: true });
      fileSystem.writeFileSync(join(directory, path), "");
    }
    runGit(["add", "."]);
    runGit(["commit", "--quiet", "-m", "change"]);
    const output = join(directory, "output");
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "../../../scripts/plan-ci.ts"), base],
      {
        cwd: directory,
        env: {
          ...process.env,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: join(directory, "summary"),
        },
      },
    );
    return new Map(
      fileSystem
        .readFileSync(output, "utf8")
        .trim()
        .split("\n")
        .map<[string, string]>((line) => {
          const separator = line.indexOf("=");
          return [line.slice(0, separator), line.slice(separator + 1)];
        }),
    );
  };

  it.each([
    "packages/conformance/npm-repositories.json",
    "packages/conformance/npm-notes.json",
    "packages/conformance/scripts/npm-corpus.ts",
    "packages/conformance/scripts/npm-conformance.ts",
    "packages/conformance/scripts/npm-options.ts",
    "packages/conformance/scripts/npm-report.ts",
    "packages/conformance/scripts/fetch-npm.ts",
  ])("checks %s without rechecking unrelated TLA recordings", (path) => {
    const plan = getPlan([path]);
    expect(plan.get("test-jobs")).toContain("pnpm --filter @tla-ts/conformance test");
    expect(plan.get("conformance-shards")).toBe("[]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it("keeps checker conformance when npm notes accompany an engine change", () => {
    const plan = getPlan([
      "packages/conformance/npm-notes.json",
      "packages/tla-ts/src/typescript/spec/frame.ts",
    ]);
    expect(plan.get("conformance-shards")).toBe("[0,1,2,3,4,5,6,7,8,9,10,11]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it.each(["packages/conformance/scripts/hosts.ts", "scripts/plan-ci.ts"])(
    "keeps every reference shard when %s changes alongside npm setup",
    (path) => {
      const plan = getPlan(["packages/conformance/scripts/fetch-npm.ts", path]);
      expect(plan.get("conformance-shards")).toBe("[0,1,2,3,4,5,6,7,8,9,10,11]");
      expect(plan.get("tlc-shards")).toBe("[0,1,2,3,4,5,6,7]");
      expect(plan.get("tlapm-shards")).toBe("[0,1]");
    },
  );
});
