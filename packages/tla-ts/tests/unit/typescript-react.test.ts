import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { runStepsInNode } from "./node-steps";
import { FIXTURES } from "./react-components";
import { typescript6 } from "./typescript-6";

const checkInTlaTs = (file: string, nodeEnv: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-fixtures-"));
  try {
    cpSync(FIXTURES, directory, { recursive: true });
    symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
    const run = spawnSync(process.execPath, [DIST_CLI, join(directory, file)], {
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
  } finally {
    rmSync(directory, { recursive: true });
  }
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
    });

    it("rejects a counter whose effect is stale", () => {
      expect(
        runStepsInNode(join(FIXTURES, "stale-effect.mjs"), ["click"], { NODE_ENV: nodeEnv }),
      ).toEqual([{ showsPresses: true }, { showsPresses: false }]);
      expect(checkInTlaTs("stale-effect.mjs", nodeEnv)).toEqual({
        verdict: "Error: Invariant showsPresses is violated.",
        states: 2,
      });
    });
  },
);

describe("renders and clicks a counter with React DOM's production client as Node runs it", () => {
  const CLIENT = join(FIXTURES, "client");

  const runClient = (after: string) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-client-"));
    try {
      symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
      copyFileSync(join(CLIENT, "dom.ts"), join(directory, "dom.ts"));
      copyFileSync(join(CLIENT, "tsconfig.json"), join(directory, "tsconfig.json"));
      const source = readFileSync(join(CLIENT, "counter.tsx"), "utf8").replace(
        'after !== "1"',
        `after !== "${after}"`,
      );
      writeFileSync(join(directory, "counter.tsx"), source);
      const environment = { ...process.env, NODE_ENV: "production" };
      // Node runs TypeScript's react-jsx emit of the counter.
      const node = spawnSync(process.execPath, ["--input-type=module"], {
        cwd: directory,
        encoding: "utf8",
        env: environment,
        input: typescript6.transpileModule(source, {
          compilerOptions: {
            jsx: typescript6.JsxEmit.ReactJSX,
            module: typescript6.ModuleKind.ESNext,
            target: typescript6.ScriptTarget.ESNext,
          },
        }).outputText,
      });
      const cli = spawnSync(process.execPath, [DIST_CLI, join(directory, "counter.tsx")], {
        encoding: "utf8",
        env: environment,
      });
      return { node: node.stdout + node.stderr, cli: cli.stdout + cli.stderr };
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  it("agrees with Node", () => {
    const outputs = runClient("1");
    expect(outputs.node).toBe("0 1\n");
    expect(outputs.cli).toContain("Model checking completed. No error has been found.");
  });

  it("rejects another text after the click", () => {
    const outputs = runClient("2");
    expect(outputs.node).toContain("Error: rendered 0 then 1");
    expect(outputs.cli).toContain("Error: rendered 0 then 1");
  });
});
