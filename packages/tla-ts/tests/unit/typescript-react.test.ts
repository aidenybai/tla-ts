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
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { runStepsInNode } from "./node-steps";

const FIXTURES = join(import.meta.dirname, "../fixtures/typescript/react");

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

type ComponentCall =
  | { kind: "render"; name: string; props: Record<string, unknown> }
  | { kind: "call"; name: string; args: unknown[] };

describe("renders the React components a file exports as react-dom/server does in Node", () => {
  const COMPONENTS = join(FIXTURES, "components");

  const checkComponents = (
    file: string,
    calls: ComponentCall[],
    replaced: [string, string] = ["", ""],
  ) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-components-"));
    try {
      symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
      copyFileSync(join(COMPONENTS, "tsconfig.json"), join(directory, "tsconfig.json"));
      const source = readFileSync(join(COMPONENTS, file), "utf8").replace(...replaced);
      writeFileSync(join(directory, file), source);
      writeFileSync(
        join(directory, "component.mjs"),
        ts.transpileModule(source, {
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ESNext,
          },
        }).outputText,
      );
      const environment = { ...process.env, NODE_ENV: "production" };
      const node = spawnSync(process.execPath, ["--input-type=module"], {
        cwd: directory,
        encoding: "utf8",
        env: environment,
        input: `import { createElement } from "react";
import { renderToString } from "react-dom/server";
const exported = await import("./component.mjs");
for (const call of ${JSON.stringify(calls)}) {
  try {
    if (call.kind === "render") renderToString(createElement(exported[call.name], call.props));
    else exported[call.name](...call.args);
  } catch (error) {
    console.log(\`\${call.name} throws: \${error.name}: \${error.message}\`);
  }
}`,
      });
      const cli = spawnSync(process.execPath, [DIST_CLI, join(directory, file)], {
        encoding: "utf8",
        env: environment,
      });
      const output = cli.stdout + cli.stderr;
      return {
        node: (node.stdout + node.stderr).split("\n").filter((line) => line !== ""),
        notes: output.split("\n").filter((line) => line.startsWith("tla-ts ")),
        thrown: [...output.matchAll(/^"(\w+ throws.*)"$/gm)].map((match) => match[1]),
        isPassing: output.includes("Model checking completed. No error has been found."),
      };
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  const COUNTER = [0, 1].map((start): ComponentCall => ({
    kind: "render",
    name: "Counter",
    props: { start },
  }));

  it("renders a component whose state a hook keeps", () => {
    expect(checkComponents("counter.tsx", COUNTER)).toEqual({
      node: [],
      notes: [
        "tla-ts renders Counter as a React component with react-dom/server's renderToString, for each props value of { start: 0 | 1; }",
      ],
      thrown: [],
      isPassing: true,
    });
  });

  it("rejects a component that reads the state a hook leaves unset", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, [
      "useState(() => ({ value: start }))",
      "useState<{ value: number }>()",
    ]);
    const thrown =
      "Counter throws: TypeError: Cannot read properties of undefined (reading 'value')";
    expect(outcome.node).toEqual([thrown, thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.isPassing).toBe(false);
  });

  const GREETING = ["ada", "lin", "max"].map((id): ComponentCall => ({
    kind: "render",
    name: "Greeting",
    props: { id },
  }));

  it("rejects a component whose render reads a field of undefined", () => {
    const outcome = checkComponents("greeting.tsx", GREETING);
    const thrown =
      "Greeting throws: TypeError: Cannot read properties of undefined (reading 'first')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.isPassing).toBe(false);
  });

  it("accepts the component once its render guards the read", () => {
    const outcome = checkComponents("greeting.tsx", GREETING, [
      "people[id].first",
      'people[id]?.first ?? "you"',
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.isPassing).toBe(true);
  });

  const GATE = ["open", "closed"].map((mode): ComponentCall => ({
    kind: "render",
    name: "Gate",
    props: { mode },
  }));

  it("notes an error that a component throws on purpose", () => {
    const outcome = checkComponents("gate.tsx", GATE);
    expect(outcome.node).toEqual(["Gate throws: Error: the gate is closed"]);
    expect(outcome.thrown).toEqual(["Gate throws (not a violation): the gate is closed"]);
    expect(outcome.isPassing).toBe(true);
  });

  it("rejects the component where the engine throws in its place", () => {
    const outcome = checkComponents("gate.tsx", GATE, [
      'throw new Error("the gate is closed")',
      "(mode as unknown as { close(): void }).close()",
    ]);
    const thrown = "Gate throws: TypeError: mode.close is not a function";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.isPassing).toBe(false);
  });

  const BADGE: ComponentCall[] = [
    { kind: "render", name: "Badge", props: {} },
    ...[0, 1, 2].map((count): ComponentCall => ({ kind: "call", name: "plural", args: [count] })),
  ];

  it("calls a function that isn't a component as before", () => {
    expect(checkComponents("badge.tsx", BADGE)).toEqual({
      node: [],
      notes: [
        "tla-ts renders Badge as a React component with react-dom/server's renderToString, with no props",
      ],
      thrown: [],
      isPassing: true,
    });
  });

  it("rejects the function where a call of it throws", () => {
    const outcome = checkComponents("badge.tsx", BADGE, [
      '["none", "one", "many"]',
      '["none", "one"]',
    ]);
    const thrown =
      "plural throws: TypeError: Cannot read properties of undefined (reading 'toUpperCase')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.isPassing).toBe(false);
  });
});
