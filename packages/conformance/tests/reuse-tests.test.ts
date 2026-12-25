import { describe, expect, it } from "vite-plus/test";
import {
  getTestedMerge,
  hasFullConformance,
  hasPackageChecks,
  isSameMerge,
} from "../../../scripts/reuse-tests";

describe("unit tests on a pull request", () => {
  const merge = "665778f161f4b78c62961929aee0c8a6660fe3e4";
  const plan = `Plan checks for ${merge}`;
  const jobs = [
    { task: "test 1/2", command: "bun run --cwd packages/tla-ts vp test run --shard=1/2" },
    { task: "test 2/2", command: "bun run --cwd packages/tla-ts vp test run --shard=2/2" },
    {
      task: "test cli",
      command: "bun run --cwd packages/tla-ts vp test run tests/unit/typescript-cli.test.ts",
    },
  ];
  const first = "test 1/2\tRun bun run --cwd packages/tla-ts vp test run --shard=1/2";
  const second = "test 2/2\tRun bun run --cwd packages/tla-ts vp test run --shard=2/2";
  const cli =
    "test cli\tRun bun run --cwd packages/tla-ts vp test run tests/unit/typescript-cli.test.ts";

  it("requires the same tree and the same two parents in order", () => {
    const expected = {
      tree: "2006966e42a68207963a719b5de3a6ebfe35730b",
      base: "718a57dbd143c18174413696e16d80fed58d5d34",
      head: "aa9a05877f5a0736786af3f9fce8ffa784052bbb",
    };
    const tested =
      "2006966e42a68207963a719b5de3a6ebfe35730b 718a57dbd143c18174413696e16d80fed58d5d34 aa9a05877f5a0736786af3f9fce8ffa784052bbb";
    expect(isSameMerge(expected, tested)).toBe(true);
    expect(isSameMerge({ ...expected, tree: merge }, tested)).toBe(false);
    expect(isSameMerge({ ...expected, base: merge }, tested)).toBe(false);
    expect(isSameMerge({ ...expected, head: merge }, tested)).toBe(false);
    expect(isSameMerge({ ...expected, base: expected.head, head: expected.base }, tested)).toBe(
      false,
    );
    expect(isSameMerge(expected, "")).toBe(false);
  });

  it("accepts a successful run that covers every planned job", () => {
    expect(getTestedMerge(jobs, [cli, plan, first, second, "build"])).toBe(merge);
  });

  it("runs tests again if a shard or the tested commit is missing", () => {
    expect(getTestedMerge(jobs, [plan, cli, first])).toBeUndefined();
    expect(getTestedMerge(jobs, [plan, cli, first, first])).toBeUndefined();
    expect(getTestedMerge(jobs, [cli, first, second])).toBeUndefined();
    expect(getTestedMerge([], [plan])).toBeUndefined();
    expect(
      getTestedMerge(jobs, [`Plan checks for ${merge.slice(0, 7)}`, cli, first, second]),
    ).toBeUndefined();
  });

  it("runs tests again if a passing job ran a different command", () => {
    expect(getTestedMerge(jobs, [plan, first, second, `${cli} -t exports`])).toBeUndefined();
    expect(getTestedMerge(jobs, [plan, first, second, "test cli"])).toBeUndefined();
  });
});

describe("package checks on a pull request", () => {
  const steps = [
    "build, typecheck and lint\tRun bun install --frozen-lockfile",
    "build, typecheck and lint\tRun ./.github/actions/build",
    "build, typecheck and lint\tRun bun run publint",
    "build, typecheck and lint\tRun bun run typecheck",
    "build, typecheck and lint\tRun bun run check",
  ];

  it("accepts all package checks even when there are no unit tests to run", () => {
    const merge = "24a77a0b76fc52ee09f13ba5f97b338d2dfe53fb";
    expect(hasPackageChecks(steps)).toBe(true);
    expect(getTestedMerge([], [...steps, `Plan checks for ${merge}`])).toBe(merge);
  });

  it("requires all planned checks when the parent has no passing push", () => {
    const merge = "dd535ff901c47a4103018acae4af1132395db5ca";
    const jobs = [{ task: "test cli", command: "bun run test" }];
    const successes = [
      `Plan checks for ${merge}`,
      "test cli\tRun bun run test",
      "conformance 0/2\tRun full conformance",
      "conformance 1/2\tRun full conformance",
      ...steps,
    ];
    expect(getTestedMerge(jobs, successes, [0, 1])).toBe(merge);
    expect(getTestedMerge([], successes, [0, 1])).toBeUndefined();
    expect(getTestedMerge(jobs, successes, [])).toBeUndefined();
    for (const step of successes) {
      const partial = successes.filter((name) => name !== step);
      expect(getTestedMerge(jobs, partial, [0, 1])).toBeUndefined();
    }
  });

  it("requires each command in the package job", () => {
    for (const step of steps) {
      const partial = steps.filter((name) => name !== step);
      expect(hasPackageChecks(partial)).toBe(false);
      expect(
        hasPackageChecks([...partial, step.replace("build, typecheck and lint", "test")]),
      ).toBe(false);
    }
  });
});

describe("conformance reports on a pull request", () => {
  const first = "conformance 0/2\tRun full conformance";
  const second = "conformance 1/2\tRun full conformance";

  it("accepts all shards of a full run", () => {
    expect(hasFullConformance([0, 1], [second, first])).toBe(true);
  });

  it("rejects missing shards and a different shard count", () => {
    expect(hasFullConformance([0, 1], [first, first])).toBe(false);
    expect(hasFullConformance([0], [first, second])).toBe(false);
    expect(hasFullConformance([], [])).toBe(false);
  });

  it("rejects a filtered run with the same job names", () => {
    expect(hasFullConformance([0, 1], [first, "conformance 1/2\tRun filtered conformance"])).toBe(
      false,
    );
  });
});
