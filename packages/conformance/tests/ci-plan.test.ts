import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { fileSystem } from "../../tla-ts/src/file-system";

describe("npm CI plans", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-ci-plan-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));

  const getPlan = (paths: string[], studyRun?: string) => {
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
    fileSystem.writeFileSync(output, "");
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "../../../scripts/plan-ci.ts"), base],
      {
        cwd: directory,
        env: {
          ...process.env,
          GITHUB_OUTPUT: output,
          STUDY_RUN: studyRun,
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

  const expectFullConformance = (plan: Map<string, string>) => {
    expect(plan.get("conformance-shards")).toBe("[0,1]");
    expect(plan.get("conformance-filters")).toBe("");
  };

  const expectNpmChecks = (plan: Map<string, string>) => {
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      {
        task: "test",
        command:
          "TLA_TS_TEST_BUILD=runtime bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/website-properties.test.ts tests/unit/npm-conformance.test.ts && bun run --cwd packages/conformance test",
      },
    ]);
    expect(plan.get("conformance-shards")).toBe("[]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  };

  it.each([
    "packages/conformance/npm-repositories.json",
    "packages/conformance/npm-notes.json",
    "packages/conformance/study-revisions.ts",
    "packages/conformance/scripts/npm-corpus.ts",
    "packages/conformance/scripts/npm-conformance.ts",
    "packages/conformance/scripts/npm-options.ts",
    "packages/conformance/scripts/npm-report.ts",
    "packages/conformance/scripts/fetch-npm.ts",
    "packages/conformance/scripts/check-npm-studies.ts",
    "packages/conformance/scripts/generate-bug-models.ts",
    "packages/conformance/scripts/npm-study.ts",
    "packages/conformance/scripts/study-revision.ts",
    "packages/conformance/tests/bug-models.test.ts",
    "packages/conformance/tests/npm-corpus.test.ts",
    "packages/conformance/tests/npm-report.test.ts",
    "packages/conformance/tests/study-revision.test.ts",
    "packages/conformance/npm-entries/entry-basic-ftp.mjs",
    "packages/conformance/npm-entries/entry-ajv-esm-require.ts",
    "packages/conformance/featured-studies/effect.json",
  ])("checks %s without rechecking unrelated TLA recordings", (path) => {
    expectNpmChecks(getPlan([path]));
  });

  it("checks the npm tools and their generated models once in a study update", () => {
    expectNpmChecks(
      getPlan([
        "packages/conformance/npm-extra-repositories.json",
        "packages/conformance/npm-studies.ts",
        "packages/conformance/scripts/generate-bug-models.ts",
        "packages/conformance/tests/bug-models.test.ts",
        "packages/website/bug-models/cytoscape-circle-layout-ignores-sort.json",
      ]),
    );
  });

  it.each([
    ["packages/conformance/scripts/check-measurements.ts"],
    [
      "packages/conformance/measurements/performance.ts",
      "packages/conformance/scripts/npm-corpus.ts",
    ],
  ])("keeps the measurement proofs when %s changes", (...paths) => {
    const plan = getPlan(paths);
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      {
        task: "test",
        command:
          "TLA_TS_TEST_BUILD=runtime bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/website-properties.test.ts tests/unit/npm-measurements.test.ts tests/unit/npm-conformance.test.ts && bun run --cwd packages/conformance test",
      },
    ]);
    expect(plan.get("conformance-shards")).toBe("[]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it("checks the published source locations when only a bug model changes", () => {
    const plan = getPlan(["packages/website/bug-models/cytoscape-circle-layout-ignores-sort.json"]);
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      { task: "test", command: "bun run --cwd packages/conformance test tests/bug-models.test.ts" },
    ]);
  });

  it("skips tests for documentation in the npm inputs and outputs", () => {
    const plan = getPlan([
      "packages/conformance/npm-entries/README.md",
      "packages/website/bug-models/README.md",
    ]);
    expect(plan.get("test-jobs")).toBe("[]");
  });

  it("checks the website once when a study adds a repository and a bug model", () => {
    const plan = getPlan([
      "packages/conformance/npm-extra-repositories.json",
      "packages/conformance/npm-studies.ts",
      "packages/website/bug-models/cytoscape-circle-layout-ignores-sort.json",
      "packages/website/scripts/popularity.json",
    ]);
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      {
        task: "test",
        command:
          "TLA_TS_TEST_BUILD=none bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/website-properties.test.ts && bun run --cwd packages/conformance test tests/bug-models.test.ts",
      },
    ]);
    expect(plan.get("conformance-shards")).toBe("[]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it("rechecks the study inputs that changed since the pull request passed", () => {
    const plan = getPlan(
      [
        "packages/conformance/npm-studies.ts",
        "packages/website/bug-models/cytoscape-circle-layout-ignores-sort.json",
        "packages/website/scripts/popularity.json",
      ],
      "50939339563",
    );
    expect(plan.get("reports")).toBe("50939339563");
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      {
        task: "test",
        command:
          "TLA_TS_TEST_BUILD=none bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/website-properties.test.ts && bun run --cwd packages/conformance test tests/bug-models.test.ts",
      },
    ]);
  });

  it.each([
    "packages/tla-ts/src/values.ts",
    "packages/tla-ts/tests/unit/check.test.ts",
    "packages/conformance/scripts/hosts.ts",
    "packages/conformance/test/tlc/HourClock.tla",
    "packages/website/scripts/npm-bugs.ts",
    ".github/workflows/ci.yml",
    "scripts/plan-ci.ts",
  ])("keeps the original push plan when a study and %s changed", (path) => {
    const plan = getPlan(["packages/conformance/npm-studies.ts", path], "50939339563");
    expect(plan.get("reports")).toBeUndefined();
    expect(plan.get("test-jobs")).toBeUndefined();
  });

  it("runs the website and changed unit tests when a fuzz study changes", () => {
    const plan = getPlan([
      "packages/conformance/fuzz-studies.ts",
      "packages/tla-ts/tests/unit/step-engine.test.ts",
    ]);
    expect(plan.get("test-jobs")).toContain("tests/unit/website-properties.test.ts");
    expect(plan.get("test-jobs")).toContain("tests/unit/step-engine.test.ts");
    expect(plan.get("test-jobs")).toContain("TLA_TS_TEST_BUILD=runtime");
    expect(plan.get("conformance-shards")).toBe("[]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it("runs a changed JS.tla test alongside a study without running the corpus", () => {
    const plan = getPlan([
      "packages/conformance/npm-studies.ts",
      "packages/tla-ts/tests/unit/js-tla-native-bindings.test.ts",
    ]);
    expect(plan.get("test-jobs")).toContain("tests/unit/website-properties.test.ts");
    expect(plan.get("test-jobs")).toContain("tests/unit/js-tla-native-bindings.test.ts");
    expect(plan.get("test-jobs")).toContain("TLA_TS_TEST_BUILD=none");
    expect(plan.get("test-jobs")).not.toContain("TLA_TS_TEST_BUILD=runtime");
    expect(plan.get("test-jobs")).not.toContain("tests/unit/typescript-js-tla-corpus.test.ts");
  });

  it.each([
    ["packages/tla-ts/src/values.ts", "true"],
    ["packages/tla-ts/vite.config.ts", "true"],
    ["packages/tla-ts/package.json", "true"],
    ["packages/tla-ts/scripts/js-tla-runtime.ts", "true"],
    ["packages/tla-ts/tests/fixtures/typescript/windows/ok.ts", "true"],
    ["bun.lock", "true"],
    [".github/workflows/ci.yml", "true"],
    ["packages/tla-ts/tests/unit/check.test.ts", "false"],
    ["packages/conformance/npm-studies.ts", "false"],
    ["packages/website/src/app/page.tsx", "false"],
    ["AGENTS.md", "false"],
  ])("plans the Windows package check after a change to %s: %s", (path, isAffected) => {
    expect(getPlan([path]).get("is-package-affected")).toBe(isAffected);
  });

  it("runs the whole corpus in one job when an engine change requires the full suite", () => {
    const plan = getPlan(["packages/tla-ts/src/evaluate.ts"]);
    const jobs = JSON.parse(plan.get("test-jobs") ?? "");
    expect(jobs).toHaveLength(10);
    expect(jobs).toContainEqual({
      task: "test corpus 1/1",
      command:
        "JS_TLA_WORKERS=4 CORPUS_SHARD=0/1 TLA_TS_TEST_BUILD=none bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/typescript-js-tla-corpus.test.ts tests/unit/js-tla-native.test.ts tests/unit/typescript-js-tla-modules.test.ts tests/unit/js-tla-native-bindings.test.ts tests/unit/js-tla-native-errors.test.ts",
    });
  });

  it("runs both halves of a changed corpus from source and builds the CLI for its own tests", () => {
    const plan = getPlan([
      "packages/tla-ts/tests/unit/typescript-js-tla-corpus.test.ts",
      "packages/tla-ts/tests/unit/typescript-cli.test.ts",
    ]);
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      {
        task: "test cli 1/2",
        command:
          "TLA_TS_TEST_BUILD=runtime bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/typescript-cli.test.ts",
      },
      {
        task: "test corpus 1/2",
        command:
          "JS_TLA_WORKERS=4 CORPUS_SHARD=0/2 TLA_TS_TEST_BUILD=none bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/typescript-js-tla-corpus.test.ts",
      },
      {
        task: "test corpus 2/2",
        command:
          "JS_TLA_WORKERS=4 CORPUS_SHARD=1/2 TLA_TS_TEST_BUILD=none bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/typescript-js-tla-corpus.test.ts",
      },
    ]);
  });

  it("runs the npm proofs and website tests once for changes to measured studies", () => {
    const plan = getPlan([
      "packages/conformance/measurements/correctness.ts",
      "packages/conformance/measurements/performance.ts",
    ]);
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      {
        task: "test",
        command:
          "TLA_TS_TEST_BUILD=none bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/website-properties.test.ts tests/unit/npm-measurements.test.ts",
      },
    ]);
    expect(plan.get("conformance-shards")).toBe("[]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it("builds the CLI for the slow Z3 test when the study model changes", () => {
    const plan = getPlan(["packages/conformance/measurements/model.ts"]);
    expect(JSON.parse(plan.get("test-jobs") ?? "")).toEqual([
      {
        task: "test",
        command:
          "TLA_TS_TEST_BUILD=runtime bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/website-properties.test.ts tests/unit/npm-measurements.test.ts tests/unit/npm-measurements-slow-z3.test.ts",
      },
    ]);
  });

  it("keeps all tests and checker conformance when a study accompanies an engine change", () => {
    const plan = getPlan([
      "packages/conformance/npm-studies.ts",
      "packages/tla-ts/src/typescript/spec/frame.ts",
    ]);
    expect(plan.get("test-jobs")).toBe(
      getPlan(["packages/tla-ts/src/typescript/spec/frame.ts"]).get("test-jobs"),
    );
    expect(plan.get("test-jobs")).toContain(
      "TLA_TS_TEST_BUILD=runtime bun run --cwd packages/tla-ts vp test run --maxWorkers=4 --shard=1/2",
    );
    expect(plan.get("test-jobs")).toContain(
      "TLA_TS_TEST_BUILD=runtime bun run --cwd packages/tla-ts vp test run --maxWorkers=4 --shard=2/2",
    );
    expectFullConformance(plan);
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it("runs the conformance tests in their own job when an engine change needs every test", () => {
    const plan = getPlan(["packages/tla-ts/src/typescript/spec/frame.ts"]);
    const jobs: { task: string; command: string }[] = JSON.parse(plan.get("test-jobs") ?? "");
    const command = "bun run --cwd packages/conformance test";
    expect(jobs.filter((job) => job.command.includes(command))).toEqual([
      {
        task: "test conformance",
        command: `TLA_TS_TEST_BUILD=runtime bun run --cwd packages/tla-ts vp test run --maxWorkers=4 tests/unit/npm-conformance.test.ts && ${command}`,
      },
    ]);
    expect(
      jobs.filter((job) => job.command.includes("--exclude tests/unit/npm-conformance.test.ts")),
    ).toHaveLength(2);
  });

  it("keeps checker conformance when npm notes accompany an engine change", () => {
    const plan = getPlan([
      "packages/conformance/npm-notes.json",
      "packages/tla-ts/src/typescript/spec/frame.ts",
    ]);
    expectFullConformance(plan);
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it.each(["packages/conformance/package.json", "packages/conformance/vite.config.ts"])(
    "checks %s without the reference tools, whose recordings it can't change",
    (path) => {
      const plan = getPlan([path]);
      expect(plan.get("test-jobs")).toContain("--shard=2/2");
      expectFullConformance(plan);
      expect(plan.get("tlc-shards")).toBe("[]");
      expect(plan.get("tlapm-shards")).toBe("[]");
    },
  );

  it.each([
    ".github/CODEOWNERS",
    ".github/ISSUE_TEMPLATE/bug.yml",
    ".github/workflows/outside-pr.yml",
  ])("skips tests and conformance for %s", (path) => {
    const plan = getPlan([path]);
    expect(plan.get("test-jobs")).toBe("[]");
    expect(plan.get("conformance-shards")).toBe("[]");
    expect(plan.get("tlc-shards")).toBe("[]");
    expect(plan.get("tlapm-shards")).toBe("[]");
  });

  it.each(["packages/conformance/scripts/hosts.ts", "scripts/plan-ci.ts"])(
    "keeps every reference shard when %s changes alongside npm setup",
    (path) => {
      const plan = getPlan(["packages/conformance/scripts/fetch-npm.ts", path]);
      expect(plan.get("test-jobs")).toContain("--shard=2/2");
      expectFullConformance(plan);
      expect(plan.get("tlc-shards")).toBe("[0,1,2,3,4,5,6,7]");
      expect(plan.get("tlapm-shards")).toBe("[0,1]");
    },
  );

  it("checks the website and both recording directories when a study and recordings change", () => {
    const plan = getPlan([
      "packages/conformance/npm-studies.ts",
      "packages/conformance/test/tlc/checker/actions/angle_next_action.tla",
      "packages/conformance/test/tlapm/smoke/arith_by_smt.tla",
    ]);
    expect(plan.get("test-jobs")).toContain("tests/unit/website-properties.test.ts");
    expect(plan.get("conformance-shards")).toBe("[0]");
    expect(plan.get("tlc-shards")).toBe("[0]");
    expect(plan.get("tlapm-shards")).toBe("[0]");
    expect(plan.get("conformance-filters")).toBe("test/tlapm/smoke/ test/tlc/checker/actions/");
    expect(plan.get("tlc-filters")).toBe("test/tlc/checker/actions/");
    expect(plan.get("tlapm-filters")).toBe("test/tlapm/smoke/");
  });
});
