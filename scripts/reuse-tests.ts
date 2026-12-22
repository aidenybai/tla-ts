import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

interface TestJob {
  task: string;
  command: string;
}

interface Merge {
  tree: string;
  base: string;
  head: string;
}

export const isSameMerge = (expected: Merge, tested: string): boolean =>
  tested === `${expected.tree} ${expected.base} ${expected.head}`;

export const hasPackageChecks = (successes: string[]): boolean =>
  [
    "pnpm install --frozen-lockfile",
    "./.github/actions/build",
    "pnpm run publint",
    "pnpm run typecheck:packages",
    "pnpm run check",
  ].every((command) => successes.includes(`build, typecheck and lint\tRun ${command}`));

export const getTestedMerge = (
  jobs: TestJob[],
  successes: string[],
  pendingShards?: number[],
): string | undefined => {
  if (
    pendingShards !== undefined &&
    (jobs.length === 0 ||
      !hasPackageChecks(successes) ||
      !hasFullConformance(pendingShards, successes))
  )
    return undefined;
  if (
    (jobs.length === 0 && !hasPackageChecks(successes)) ||
    jobs.some((job) => !successes.includes(`${job.task}\tRun ${job.command}`))
  )
    return undefined;
  for (const name of successes) {
    const match = /^Plan checks for ([a-f0-9]{40})$/.exec(name);
    if (match) return match[1];
  }
  return undefined;
};

export const hasFullConformance = (shards: number[], successes: string[]): boolean =>
  shards.length > 0 &&
  shards.every((shard) =>
    successes.includes(`conformance ${shard}/${shards.length}\tRun full conformance`),
  );

const query = (path: string, filter: string) => {
  const result = spawnSync(
    "gh",
    ["api", `repos/${process.env.GITHUB_REPOSITORY}/${path}`, "--jq", filter],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  return result.status === 0 ? result.stdout.trim() : "";
};

const hasCiChanges = (base: string, commit: string) =>
  spawnSync("git", [
    "diff",
    "--quiet",
    base,
    commit,
    "--",
    ".github",
    "scripts/plan-ci.ts",
    "scripts/reuse-tests.ts",
  ]).status !== 0;

type VerifiedRun =
  | { kind: "compare"; run: string; merge: string }
  | { kind: "reuse"; run: string; hasTests: boolean; hasPackages: boolean; hasReports: boolean };

const getVerifiedRun = (): VerifiedRun | undefined => {
  const revision = spawnSync("git", ["rev-parse", "HEAD", "HEAD^1", "HEAD^{tree}"], {
    encoding: "utf8",
  });
  if (revision.status !== 0) return undefined;
  const [commit, base, tree] = revision.stdout.trim().split("\n");
  const lastSuccess = process.env.BASE;
  if (
    base !== process.env.BEFORE ||
    commit !== process.env.GITHUB_SHA ||
    !lastSuccess ||
    hasCiChanges(base, commit) ||
    (lastSuccess !== base && hasCiChanges(lastSuccess, commit))
  )
    return undefined;

  const request = query(
    `commits/${commit}/pulls`,
    `.[] | select(.merged_at and .merge_commit_sha == "${commit}" and .base.ref == "main" and .head.repo.id == .base.repo.id) | [.head.sha, .base.sha] | join(" ")`,
  );
  if (!/^[a-f0-9]{40} [a-f0-9]{40}$/.test(request)) return undefined;
  const [head, originalBase] = request.split(" ");
  const run = query(
    `actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=1`,
    '.workflow_runs[] | select(.conclusion == "success" and .run_attempt == 1 and .head_repository.id == .repository.id) | .id',
  );
  if (!/^\d+$/.test(run)) return undefined;
  const successes = query(
    `actions/runs/${run}/jobs?per_page=100`,
    `.jobs[] | select(.conclusion == "success") | .name as $job |
      .steps[] | select(.conclusion == "success") |
      if $job == "plan" then .name else [$job, .name] | join("\\t") end`,
  );
  const jobs: TestJob[] = JSON.parse(process.env.TEST_JOBS ?? "[]");
  const steps = successes.split("\n");
  const shards: number[] = JSON.parse(process.env.CONFORMANCE_SHARDS ?? "[]");
  const merge = getTestedMerge(jobs, steps, lastSuccess === base ? undefined : shards);
  if (!merge) return undefined;
  const tested = query(`git/commits/${merge}`, '[.tree.sha, .parents[].sha] | join(" ")');
  const hasReports = hasFullConformance(shards, steps);
  const hasPackages = hasPackageChecks(steps);
  const hasTests = jobs.length > 0;
  if (isSameMerge({ tree, base, head }, tested))
    return { kind: "reuse", run, hasTests, hasPackages, hasReports };

  const originalTree = tested.split(" ")[0];
  if (
    originalBase === base ||
    originalTree === tree ||
    !/^[a-f0-9]{40}$/.test(originalTree) ||
    !isSameMerge({ tree: originalTree, base: originalBase, head }, tested) ||
    !hasTests ||
    !hasPackages ||
    !hasReports
  )
    return undefined;
  return { kind: "compare", run, merge };
};

if (import.meta.main) {
  const verified = getVerifiedRun();
  if (verified?.kind === "compare" && process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `study-base=${verified.merge}\nstudy-run=${verified.run}\n`,
    );
  if (verified?.kind === "reuse" && process.env.GITHUB_OUTPUT && process.env.GITHUB_STEP_SUMMARY) {
    const url = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${verified.run}`;
    if (verified.hasTests) appendFileSync(process.env.GITHUB_OUTPUT, `run=${verified.run}\n`);
    if (verified.hasPackages)
      appendFileSync(process.env.GITHUB_OUTPUT, `packages=${verified.run}\n`);
    if (verified.hasReports) appendFileSync(process.env.GITHUB_OUTPUT, `reports=${verified.run}\n`);
    const checks = [
      verified.hasPackages && "package checks",
      verified.hasTests && "unit tests",
      verified.hasReports && "conformance",
    ]
      .filter(Boolean)
      .join(", ");
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\n[Run ${verified.run}](${url}) passed the planned ${checks} on this tree and base commit.\n`,
    );
  }
}
