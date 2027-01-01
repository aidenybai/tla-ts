import ts from "@typescript/typescript6";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { addFocus, getDriverCode, getFocusUse } from "../../src/typescript/spec/dom-focus";
import { DOM_MODEL, DOM_MODULE, DRIVER, DRIVER_IMPORT } from "../../src/typescript/spec/react";
import { DIST_CLI } from "./cli-harness";
import { typescript6 } from "./typescript-6";

const INDEX = pathToFileURL(join(import.meta.dirname, "../../dist/index.js")).href;

export const FIXTURES = join(import.meta.dirname, "../fixtures/typescript/react");

export type ComponentStep =
  | { kind: "render"; name: string; props?: Record<string, unknown> }
  | { kind: "call"; name: string; args: unknown[] }
  | { kind: "renderHook"; name: string; args: unknown[] }
  | { kind: "mount"; name: string; props?: Record<string, unknown> }
  | { kind: "fire"; event: string; holds?: string }
  | { kind: "view" }
  | { kind: "wait" }
  | { kind: "settle"; event: string };

export const COMPONENTS = join(FIXTURES, "components");

const useProgram = <Result>(
  file: string,
  replaced: [string, string][],
  run: (directory: string) => Result,
) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-components-"));
  try {
    symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
    copyFileSync(join(COMPONENTS, "tsconfig.json"), join(directory, "tsconfig.json"));
    const source = replaced.reduce(
      (text, pair) => text.replace(...pair),
      readFileSync(join(COMPONENTS, file), "utf8"),
    );
    writeFileSync(join(directory, file), source);
    for (const match of source.matchAll(/^import "\.\/([\w.-]+)";$/gm))
      copyFileSync(join(COMPONENTS, match[1]), join(directory, match[1]));
    writeFileSync(
      join(directory, "component.mjs"),
      typescript6
        .transpileModule(source, {
          compilerOptions: {
            jsx: typescript6.JsxEmit.ReactJSX,
            module: typescript6.ModuleKind.ESNext,
            target: typescript6.ScriptTarget.ESNext,
          },
        })
        .outputText.replace('from "tla"', `from ${JSON.stringify(INDEX)}`),
    );
    const focusUse = getFocusUse([
      ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX),
    ]);
    writeFileSync(join(directory, "dom.mjs"), addFocus(DOM_MODEL, focusUse));
    writeFileSync(
      join(directory, "driver.mjs"),
      `${DRIVER_IMPORT.replace(DOM_MODULE, "./dom.mjs")}${getDriverCode(focusUse)}\nexport { ${Object.values(DRIVER).join(", ")} };\n`,
    );
    return run(directory);
  } finally {
    rmSync(directory, { recursive: true });
  }
};

const runSteps = (directory: string, steps: ComponentStep[], nodeEnv: string) => {
  const node = spawnSync(process.execPath, ["--allow-natives-syntax", "--input-type=module"], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: nodeEnv },
    input: `const getBuiltinModule = process.getBuiltinModule;
process.getBuiltinModule = (name, kind) =>
  name === "${DOM_MODULE}" && kind === "jobs" ? %PerformMicrotaskCheckpoint() : getBuiltinModule(name);
const runTask = (run) =>
  new Promise((resolve, reject) =>
    setImmediate(() => {
      try {
        resolve(run());
      } catch (error) {
        reject(error);
      }
    }),
  );
const driver = await import("./driver.mjs");
const exported = await import("./component.mjs");
for (const step of ${JSON.stringify(steps)}) {
try {
  if (step.kind === "render") driver.${DRIVER.render}(exported[step.name], step.props);
  else if (step.kind === "call") exported[step.name](...step.args);
  else if (step.kind === "renderHook") driver.${DRIVER.renderHook}(exported[step.name], ...step.args);
  else if (step.kind === "mount") driver.${DRIVER.mount}(exported[step.name], step.props);
  else if (step.kind === "view") console.log(driver.${DRIVER.view}()[1]);
  else if (step.kind === "wait") await new Promise((resolve) => setTimeout(resolve, 1000));
  else if (step.kind === "settle") {
    await new Promise((resolve) => setTimeout(resolve, 100));
    driver.${DRIVER.rethrow}();
  }
  else {
    const [kind, label, value] = step.event.match(/^(\\w+) (\\w+ \\d+)(?: (.*))?$/).slice(1);
    await runTask(() => driver.${DRIVER.fire}(kind, label, value === undefined ? "" : JSON.parse(value)));
    if (step.holds !== undefined) console.log(\`\${step.event}: \${step.holds} is \${exported[step.holds]()}\`);
  }
} catch (error) {
  console.log(\`\${step.name ?? step.event} throws: \${error.name}: \${error.message}\`);
}
}`,
  });
  return (node.stdout + node.stderr).split("\n").filter((line) => line !== "");
};

export const runComponents = (
  file: string,
  steps: ComponentStep[],
  replaced: [string, string][] = [],
) => useProgram(file, replaced, (directory) => runSteps(directory, steps, "production"));

export const checkComponents = (
  file: string,
  steps: ComponentStep[],
  replaced: [string, string][] = [],
  nodeEnv = "production",
  stepEngine?: string,
) =>
  useProgram(file, replaced, (directory) => {
    const environment = { ...process.env, NODE_ENV: nodeEnv };
    const cli = spawnSync(process.execPath, [DIST_CLI, "-workers", "1", join(directory, file)], {
      encoding: "utf8",
      env:
        stepEngine === undefined ? environment : { ...environment, TLA_TS_STEP_ENGINE: stepEngine },
    });
    const output = cli.stdout + cli.stderr;
    return {
      node: runSteps(directory, steps, nodeEnv),
      notes: output.split("\n").filter((line) => line.startsWith("tla-ts ")),
      thrown: [
        ...output.matchAll(/^"([\w ]+(?: \\"(?:[^"\\]|\\.)*\\")? (?:throws|leaves).*)"$/gm),
      ].map((match) => JSON.parse(`"${match[1]}"`)),
      stop: /^"(tla-ts can't[^"]*)"$/m.exec(output)?.[1],
      difference: /^.*differs from JS\.tla's:\n.*$/m.exec(output)?.[0],
      events: [...output.matchAll(/^\/\\ event = "((?:[^"\\]|\\.)*)"$/gm)].map((match) =>
        JSON.parse(`"${match[1]}"`),
      ),
      verdict:
        /^(Model checking completed\. No error has been found\.|Error: Invariant \w+ is violated\.)$/m.exec(
          output,
        )?.[1],
    };
  });

export const PASSING = "Model checking completed. No error has been found.";

export const COUNTER = [0, 1].map((start): ComponentStep => ({
  kind: "render",
  name: "Counter",
  props: { start },
}));

export const CLOCK =
  "tla-ts can't tell which way a comparison of times the host's clock gives goes outside a step or a load, which alone take each way";

export const SCHEDULER_CLOCK =
  "tla-ts can't tell which way a comparison of times the host's clock gives goes in React's scheduler outside a step or a load, which alone take each way. React schedules work after an effect or a removed element, for example";
