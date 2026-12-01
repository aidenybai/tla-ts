import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { runStepsInNode } from "./node-steps";

const FIXTURES = join(import.meta.dirname, "../fixtures/typescript/react");

const checkInTlaTs = (file: string, nodeEnv: string) => {
  const run = spawnSync(process.execPath, [DIST_CLI, join(FIXTURES, file)], {
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: nodeEnv },
  });
  const output = run.stdout + run.stderr;
  return {
    verdict:
      /^(Model checking completed\. No error has been found\.|Error: Invariant \w+ is violated\.)$/m.exec(
        output,
      )?.[1],
    states: [...output.matchAll(/^State \d+:/gm)].length,
  };
};

describe.each(["production", "development"])(
  "checks real React's %s build as Node runs it",
  (nodeEnv) => {
    it("agrees with Node", () => {
      expect(
        runStepsInNode(join(FIXTURES, "counter.mjs"), ["click", "click", "click"], {
          NODE_ENV: nodeEnv,
        }),
      ).toEqual(Array.from({ length: 4 }, () => ({ showsPresses: true })));
      expect(checkInTlaTs("counter.mjs", nodeEnv)).toEqual({
        verdict: "Model checking completed. No error has been found.",
        states: 0,
      });
    }, 300_000);

    it("rejects a counter whose effect is stale", () => {
      expect(
        runStepsInNode(join(FIXTURES, "stale-effect.mjs"), ["click"], { NODE_ENV: nodeEnv }),
      ).toEqual([{ showsPresses: true }, { showsPresses: false }]);
      expect(checkInTlaTs("stale-effect.mjs", nodeEnv)).toEqual({
        verdict: "Error: Invariant showsPresses is violated.",
        states: 2,
      });
    }, 300_000);
  },
);
