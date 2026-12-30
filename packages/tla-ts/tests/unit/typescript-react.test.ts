import ts from "@typescript/typescript6";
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
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { runStepsInNode } from "./node-steps";
import { FIXTURES } from "./react-components";

const SHOWN = "const getText = render(React.createElement(Counter));";
const CLAIM = /export const showsPresses = .*/;

const getFlushedSource = (file: string) => {
  const source = readFileSync(join(FIXTURES, file), "utf8");
  expect(source).toContain(SHOWN);
  expect(source).toMatch(CLAIM);
  return source
    .replace("let effects = 0;", "let effects = 0;\nlet flushed = 0;")
    .replace("  press = ", "  React.useEffect(() => {\n    flushed = count;\n  });\n  press = ")
    .replace(SHOWN, `${SHOWN}\nawait new Promise((resolve) => setImmediate(resolve));`)
    .replace(
      CLAIM,
      `export const showsPresses = () => {
  const shown = Number(getText().slice("count: ".length));
  return shown <= presses && (flushed !== shown || effects === shown);
};`,
    );
};

const runWithFixtures = <Result>(run: (directory: string) => Result) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-fixtures-"));
  try {
    cpSync(FIXTURES, directory, { recursive: true });
    symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
    return run(directory);
  } finally {
    rmSync(directory, { recursive: true });
  }
};

const checkInTlaTs = (path: string, nodeEnv: string) => {
  const run = spawnSync(process.execPath, [DIST_CLI, path], {
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: nodeEnv },
  });
  const output = run.stdout + run.stderr;
  return {
    verdict:
      /^(Model checking completed\. No error has been found\.|Error: Invariant \w+ is violated( by the initial state)?[.:])$/m.exec(
        output,
      )?.[1],
    steps: Array.from(output.matchAll(/^State \d+: <(.+?)(?: line .*)?>$/gm), (match) => match[1]),
  };
};

describe.each(["production", "development"])(
  "checks real React's %s build as Node runs it",
  (nodeEnv) => {
    it.each([
      ["counter.mjs", ["click", "click", "click"], [true, true, true, true]],
      ["stale-effect.mjs", ["click"], [true, false]],
    ])(
      "reports the state where the first render of %s waits in an immediate",
      (file, steps, shown) => {
        const path = join(FIXTURES, file);
        const environment = { NODE_ENV: nodeEnv };
        expect(runStepsInNode(path, steps, environment)).toEqual(
          shown.map((showsPresses) => ({ showsPresses })),
        );
        const atOnce = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            "console.log((await import(process.argv[1])).showsPresses())",
            pathToFileURL(path).href,
          ],
          { encoding: "utf8", env: { ...process.env, ...environment } },
        );
        expect(atOnce.stdout).toBe("false\n");
        expect(checkInTlaTs(path, nodeEnv)).toEqual({
          verdict: "Error: Invariant showsPresses is violated by the initial state:",
          steps: [],
        });
      },
    );

    it("agrees with Node once the effects of a render have run", () => {
      runWithFixtures((directory) => {
        const path = join(directory, "flushed.mjs");
        writeFileSync(path, getFlushedSource("counter.mjs"));
        expect(runStepsInNode(path, ["click", "click", "click"], { NODE_ENV: nodeEnv })).toEqual(
          Array.from({ length: 4 }, () => ({ showsPresses: true })),
        );
        expect(checkInTlaTs(path, nodeEnv)).toEqual({
          verdict: "Model checking completed. No error has been found.",
          steps: [],
        });
      });
    });

    it("rejects a counter whose effect is stale", () => {
      runWithFixtures((directory) => {
        const path = join(directory, "flushed.mjs");
        writeFileSync(path, getFlushedSource("stale-effect.mjs"));
        expect(runStepsInNode(path, ["click"], { NODE_ENV: nodeEnv })).toEqual([
          { showsPresses: true },
          { showsPresses: false },
        ]);
        expect(checkInTlaTs(path, nodeEnv)).toEqual({
          verdict: "Error: Invariant showsPresses is violated.",
          steps: ["Initial predicate", "click", "Immediates", "Immediates"],
        });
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
        input: ts.transpileModule(source, {
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ESNext,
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
