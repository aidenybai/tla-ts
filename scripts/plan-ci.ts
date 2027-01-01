import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const SUITE_DIRECTORY = "packages/conformance/test/";
const IGNORED_PREFIXES = [
  "docs/",
  ".changeset/",
  ".github/ISSUE_TEMPLATE/",
  "packages/website/",
  "packages/lint-plugin/",
];
const IGNORED_PATHS = new Set([
  ".gitignore",
  "LICENSE",
  ".oxfmtrc.json",
  "oxlint.config.ts",
  ".github/CODEOWNERS",
  ".github/workflows/outside-pr.yml",
  ".github/workflows/pkg-pr-new.yml",
  ".github/workflows/publish.yml",
]);
const TEST_PREFIXES = [
  "packages/tla-ts/tests/",
  "packages/tla-ts/benchmarks/",
  "packages/tla-ts/scripts/",
  "packages/conformance/tests/",
];
const PACKAGE_PREFIXES = [
  "packages/tla-ts/scripts/",
  "packages/tla-ts/tests/fixtures/typescript/windows/",
];
const CHECK_MEASUREMENTS = "packages/conformance/scripts/check-measurements.ts";
const NPM_TOOL_PATHS = new Set([
  CHECK_MEASUREMENTS,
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
]);
const NPM_STUDY_PATHS = new Set([
  "packages/conformance/npm-studies.ts",
  "packages/conformance/fuzz-studies.ts",
  "packages/conformance/npm-extra-repositories.json",
]);
const WEBSITE_TEST = "tests/unit/website-properties.test.ts";
const RECORDED_RUNS_TEST = "tests/unit/website-recorded-runs.test.ts";
const RECORDED_RUNS_INPUT =
  /^packages\/website\/(package\.json|scripts\/(programs|record-run)\.ts|src\/(lib|examples)\/[^/]+\.tsx?)$/;
const STUDY_TESTS = [WEBSITE_TEST, "tests/unit/npm-measurements.test.ts"];
const NPM_CONFORMANCE_TEST = "tests/unit/npm-conformance.test.ts";
const CONFORMANCE_TEST_COMMAND = "bun run --cwd packages/conformance test";
const UNRECORDED_PATHS = new Set([
  "packages/conformance/baselines/tla-ts.json",
  "packages/conformance/package.json",
  "packages/conformance/vite.config.ts",
]);
const RECORDING_SCRIPT = /^packages\/conformance\/scripts\/(generate|import-|record|coverage)/;
const UNIT_TEST = /^packages\/tla-ts\/(tests\/unit\/[^/]+\.test\.ts)$/;
const CORPUS = "tests/unit/typescript-js-tla-corpus.test.ts";
const CORPUS_GROUPS = [
  [CORPUS, "tests/unit/js-tla-native.test.ts", "tests/unit/typescript-js-tla-modules.test.ts"],
  [CORPUS, "tests/unit/js-tla-native-bindings.test.ts", "tests/unit/js-tla-native-errors.test.ts"],
];
const CORPUS_TESTS = [...new Set(CORPUS_GROUPS.flat())];
const SOURCE_ONLY_TESTS = [...STUDY_TESTS, RECORDED_RUNS_TEST, ...CORPUS_TESTS];
const TEST_GROUPS: TestGroup[] = [
  {
    task: "test cli 1/2",
    environment: "",
    files: ["tests/unit/typescript-cli.test.ts", "tests/unit/typescript-cli-node.test.ts"],
  },
  {
    task: "test cli 2/2",
    environment: "",
    files: [
      "tests/unit/typescript-cli-models.test.ts",
      "tests/unit/typescript-cli-modules.test.ts",
    ],
  },
  {
    task: "test js-tla",
    environment: "JS_TLA_WORKERS=4 ",
    files: [
      "tests/unit/typescript-js-tla.test.ts",
      "tests/unit/step-engine-strings.test.ts",
      "tests/unit/typescript-react-events.test.ts",
    ],
  },
  {
    task: "test react",
    environment: "",
    files: [
      "tests/unit/typescript-react.test.ts",
      "tests/unit/typescript-react-components.test.ts",
      "tests/unit/typescript-react-cookies.test.ts",
      "tests/unit/typescript-react-dom.test.ts",
      "tests/unit/typescript-react-focus.test.ts",
      "tests/unit/typescript-react-hooks.test.ts",
      "tests/unit/typescript-react-props.test.ts",
      "tests/unit/typescript-react-select.test.ts",
      "tests/unit/typescript-react-trees.test.ts",
    ],
  },
  {
    task: "test compiled-proofs 1/2",
    environment: "",
    files: [
      "tests/unit/typescript-prove-heap.test.ts",
      "tests/unit/typescript-prove-loop.test.ts",
      "tests/unit/typescript-prove-sets.test.ts",
      "tests/unit/typescript-prove-conditions.test.ts",
    ],
  },
  {
    task: "test compiled-proofs 2/2",
    environment: "",
    files: [
      "tests/unit/typescript-prove-parameters.test.ts",
      "tests/unit/typescript-prove-array-writes.test.ts",
      "tests/unit/typescript-prove-for-of.test.ts",
      "tests/unit/typescript-prove-callbacks.test.ts",
    ],
  },
];
const GROUPED_TESTS = [...TEST_GROUPS.flatMap((group) => group.files), ...CORPUS_TESTS];

interface Effects {
  isTesting: boolean;
  isConforming: boolean;
  isRecording: boolean;
}

interface TestGroup {
  task: string;
  environment: string;
  files: string[];
}

interface TestJob {
  task: string;
  command: string;
}

interface SuitePlan {
  shards: number[];
  filters: string;
}

const runGit = (args: string[]) => spawnSync("git", args, { encoding: "utf8" });

const getLines = (text: string) => text.split("\n").filter(Boolean);

const getChangedPaths = (base: string | undefined) => {
  if (!base) return undefined;
  if (runGit(["cat-file", "-e", `${base}^{commit}`]).status !== 0)
    runGit(["fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", base]);
  const diff = runGit(["diff", "--name-only", "--no-renames", base, "HEAD"]);
  return diff.status === 0 ? getLines(diff.stdout) : undefined;
};

const isNpmTool = (path: string) =>
  NPM_TOOL_PATHS.has(path) ||
  (path.startsWith("packages/conformance/npm-entries/") && /\.(mjs|ts)$/.test(path)) ||
  (path.startsWith("packages/conformance/featured-studies/") && path.endsWith(".json"));

const isBugModel = (path: string) => /^packages\/website\/bug-models\/[^/]+\.json$/.test(path);

const isStudyInput = (path: string) =>
  NPM_STUDY_PATHS.has(path) ||
  isBugModel(path) ||
  path === "packages/website/scripts/npm-packages.json" ||
  path === "packages/website/scripts/popularity.json";

const getStudyTests = (path: string) => {
  if (path === CHECK_MEASUREMENTS) return [...STUDY_TESTS, NPM_CONFORMANCE_TEST];
  if (isNpmTool(path)) return [WEBSITE_TEST, NPM_CONFORMANCE_TEST];
  if (path === "packages/conformance/measurements/model.ts")
    return [...STUDY_TESTS, "tests/unit/npm-measurements-slow-z3.test.ts"];
  if (path.startsWith("packages/conformance/measurements/")) return STUDY_TESTS;
  if (RECORDED_RUNS_INPUT.test(path)) return [RECORDED_RUNS_TEST];
  return NPM_STUDY_PATHS.has(path) ? [WEBSITE_TEST] : undefined;
};

const getEffects = (path: string): Effects => {
  if (
    path.startsWith(SUITE_DIRECTORY) ||
    path.endsWith(".md") ||
    IGNORED_PATHS.has(path) ||
    (IGNORED_PREFIXES.some((prefix) => path.startsWith(prefix)) && !RECORDED_RUNS_INPUT.test(path))
  )
    return { isTesting: false, isConforming: false, isRecording: false };
  if (path === ".github/workflows/conformance-oracles.yml")
    return { isTesting: false, isConforming: false, isRecording: true };
  if (path.startsWith(".github/actions/solvers/"))
    return { isTesting: true, isConforming: true, isRecording: true };
  if (
    TEST_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    getStudyTests(path) !== undefined ||
    RECORDING_SCRIPT.test(path)
  )
    return { isTesting: true, isConforming: false, isRecording: false };
  if (UNRECORDED_PATHS.has(path))
    return { isTesting: true, isConforming: true, isRecording: false };
  if (path.startsWith("packages/conformance/") || path === "scripts/plan-ci.ts")
    return { isTesting: true, isConforming: true, isRecording: true };
  return { isTesting: true, isConforming: true, isRecording: false };
};

const countSuiteFiles = (directory: string) =>
  getLines(
    runGit(["ls-tree", "-r", "--name-only", "HEAD", "--", `${SUITE_DIRECTORY}${directory}/`])
      .stdout,
  ).length;

const getSuitePlan = (
  isFull: boolean,
  directories: string[],
  shardLimit: number,
  filesPerShard: number,
): SuitePlan => {
  const fileCount = isFull
    ? 0
    : directories.reduce((total, directory) => total + countSuiteFiles(directory), 0);
  const shardCount = isFull
    ? shardLimit
    : Math.min(shardLimit, Math.ceil(fileCount / filesPerShard));
  return {
    shards: [...Array(shardCount).keys()],
    filters: isFull ? "" : directories.map((directory) => `test/${directory}/`).join(" "),
  };
};

const changedPaths = getChangedPaths(process.argv[2]);
const studyRun = process.env.STUDY_RUN;
if (
  studyRun !== undefined &&
  (!changedPaths?.some((path) => NPM_STUDY_PATHS.has(path)) || !changedPaths.every(isStudyInput))
)
  process.exit(0);
const isFull = changedPaths === undefined;
const effects = (changedPaths ?? []).map(getEffects);
const suiteDirectories = [
  ...new Set(
    (changedPaths ?? [])
      .filter((path) => path.startsWith(SUITE_DIRECTORY))
      .map((path) => path.slice(SUITE_DIRECTORY.length, path.lastIndexOf("/")))
      .filter(Boolean),
  ),
];
const isConforming = isFull || effects.some((effect) => effect.isConforming);
const isPackageAffected =
  isConforming ||
  changedPaths.some((path) => PACKAGE_PREFIXES.some((prefix) => path.startsWith(prefix)));
const isRecording = isFull || effects.some((effect) => effect.isRecording);
const testFiles = changedPaths
  ?.filter((_path, index) => effects[index].isTesting)
  .flatMap((path) => getStudyTests(path) ?? path.match(UNIT_TEST)?.[1]);
const affectedTests = testFiles?.every((file) => file !== undefined)
  ? [...new Set(testFiles)]
  : undefined;

const getVitestCommand = (environment: string, args: string[]) => {
  const build = args.every((argument) => SOURCE_ONLY_TESTS.includes(argument)) ? "none" : "runtime";
  return `${environment}TLA_TS_TEST_BUILD=${build} bun run --cwd packages/tla-ts test run --maxWorkers=4 ${args.join(" ")}`;
};

const getTestJobs = (files: string[] | undefined, paths: string[]): TestJob[] => {
  const corpusGroups = files === undefined ? [CORPUS_TESTS] : CORPUS_GROUPS;
  const groups = [
    ...TEST_GROUPS,
    ...corpusGroups.map((group, index) => ({
      task: `test corpus ${index + 1}/${corpusGroups.length}`,
      environment: `JS_TLA_WORKERS=4 CORPUS_SHARD=${index}/${corpusGroups.length} `,
      files: group,
    })),
  ];
  if (files === undefined)
    return [
      ...[1, 2].map((shard) => ({
        task: `test ${shard}/2`,
        command: getVitestCommand("", [
          `--shard=${shard}/2`,
          ...[...GROUPED_TESTS, NPM_CONFORMANCE_TEST].map((file) => `--exclude ${file}`),
        ]),
      })),
      {
        task: "test conformance",
        command: `${getVitestCommand("", [NPM_CONFORMANCE_TEST])} && ${CONFORMANCE_TEST_COMMAND}`,
      },
      ...groups.map((group) => ({
        task: group.task,
        command: getVitestCommand(group.environment, group.files),
      })),
    ];
  const ungrouped = files.filter((file) => !GROUPED_TESTS.includes(file));
  const harness = paths.some(isNpmTool)
    ? CONFORMANCE_TEST_COMMAND
    : paths.some(isBugModel)
      ? `${CONFORMANCE_TEST_COMMAND} tests/bug-models.test.ts`
      : "";
  const commands = [ungrouped.length > 0 ? getVitestCommand("", ungrouped) : "", harness].filter(
    Boolean,
  );
  return [
    ...(commands.length > 0 ? [{ task: "test", command: commands.join(" && ") }] : []),
    ...groups.flatMap((group) => {
      const groupFiles = group.files.filter((file) => files.includes(file));
      return groupFiles.length > 0
        ? [{ task: group.task, command: getVitestCommand(group.environment, groupFiles) }]
        : [];
    }),
  ];
};

const testJobs = getTestJobs(affectedTests, changedPaths ?? []);

const plans = {
  conformance: getSuitePlan(isConforming, suiteDirectories, 2, 4000),
  tlc: getSuitePlan(
    isRecording,
    suiteDirectories.filter((directory) => directory.startsWith("tlc/")),
    8,
    1000,
  ),
  tlapm: getSuitePlan(
    isRecording,
    suiteDirectories.filter((directory) => directory.startsWith("tlapm/")),
    2,
    1000,
  ),
};

const describePlan = (plan: SuitePlan) => {
  if (plan.shards.length === 0) return "skip";
  return `${plan.shards.length} ${plan.shards.length === 1 ? "shard" : "shards"}, ${plan.filters ? `only ${plan.filters}` : "every test"}`;
};

const summary = [
  studyRun !== undefined
    ? `Only npm study inputs changed since [run ${studyRun}](${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${studyRun}). CI repeats the affected tests and all package checks.`
    : isFull
      ? "No base commit to compare with, so CI runs everything."
      : `${changedPaths.length} files changed since ${process.argv[2]}.`,
  "",
  `- unit tests: ${testJobs.length === 0 ? "skip" : testJobs.map((job) => job.task).join(", ")}${affectedTests === undefined || testJobs.length === 0 ? "" : ", only the affected test files"}`,
  `- conformance: ${studyRun === undefined ? describePlan(plans.conformance) : "reuse reports and run any missing shards"}`,
  `- TLC recordings: ${describePlan(plans.tlc)}`,
  `- tlapm recordings: ${describePlan(plans.tlapm)}`,
  `- package on Windows: ${isPackageAffected ? "run" : "skip"}`,
].join("\n");
console.log(summary);

const outputs = [
  ...(studyRun === undefined ? [] : [`reports=${studyRun}`]),
  `test-jobs=${JSON.stringify(testJobs)}`,
  `is-package-affected=${isPackageAffected}`,
  ...Object.entries(plans).flatMap((entry) => [
    `${entry[0]}-shards=${JSON.stringify(entry[1].shards)}`,
    `${entry[0]}-filters=${entry[1].filters}`,
  ]),
];
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${outputs.join("\n")}\n`);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## CI plan\n\n${summary}\n`);
