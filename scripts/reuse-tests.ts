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

export const getTestedMerge = (jobs: TestJob[], successes: string[]): string | undefined => {
  if (
    jobs.length === 0 ||
    jobs.some((job) => !successes.includes(`${job.task}\tRun ${job.command}`))
  )
    return undefined;
  for (const name of successes) {
    const match = /^Plan checks for ([a-f0-9]{40})$/.exec(name);
    if (match) return match[1];
  }
  return undefined;
};

const query = (path: string, filter: string) => {
  const result = spawnSync(
    "gh",
    ["api", `repos/${process.env.GITHUB_REPOSITORY}/${path}`, "--jq", filter],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  return result.status === 0 ? result.stdout.trim() : "";
};

const getVerifiedRun = () => {
  const revision = spawnSync("git", ["rev-parse", "HEAD", "HEAD^1", "HEAD^{tree}"], {
    encoding: "utf8",
  });
  if (revision.status !== 0) return undefined;
  const [commit, base, tree] = revision.stdout.trim().split("\n");
  if (base !== process.env.BASE || commit !== process.env.GITHUB_SHA) return undefined;
  const changes = spawnSync("git", [
    "diff",
    "--quiet",
    base,
    commit,
    "--",
    ".github",
    "scripts/plan-ci.ts",
    "scripts/reuse-tests.ts",
  ]);
  if (changes.status !== 0) return undefined;

  const head = query(
    `commits/${commit}/pulls`,
    `.[] | select(.merged_at and .merge_commit_sha == "${commit}" and .base.ref == "main" and .head.repo.id == .base.repo.id) | .head.sha`,
  );
  if (!/^[a-f0-9]{40}$/.test(head)) return undefined;
  const run = query(
    `actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=1`,
    '.workflow_runs[] | select(.conclusion == "success" and .run_attempt == 1 and .head_repository.id == .repository.id) | .id',
  );
  if (!/^\d+$/.test(run)) return undefined;
  const successes = query(
    `actions/runs/${run}/jobs?per_page=100`,
    `.jobs[] | select(.conclusion == "success") | .name as $job |
      .steps[] | select(.conclusion == "success") |
      if $job == "plan" then .name
      elif ($job | startswith("test")) then [$job, .name] | join("\\t")
      else empty end`,
  );
  const jobs: TestJob[] = JSON.parse(process.env.TEST_JOBS ?? "[]");
  const merge = getTestedMerge(jobs, successes.split("\n"));
  if (!merge) return undefined;
  const tested = query(`git/commits/${merge}`, '[.tree.sha, .parents[].sha] | join(" ")');
  return isSameMerge({ tree, base, head }, tested) ? run : undefined;
};

if (import.meta.main) {
  const run = getVerifiedRun();
  if (run && process.env.GITHUB_OUTPUT && process.env.GITHUB_STEP_SUMMARY) {
    const url = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${run}`;
    appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\n[Run ${run}](${url}) passed every planned unit test job on this tree and base commit.\n`,
    );
  }
}
