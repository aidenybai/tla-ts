import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const DRIVER = `const [file, ...steps] = process.argv.slice(1);
const module = await import(file);
const checks = Object.keys(module).filter((name) => !steps.includes(name));
const results = [];
const record = () => results.push(Object.fromEntries(checks.map((name) => [name, module[name]()])));
let index = 0;
process.on("beforeExit", () => {
  if (index >= steps.length) return;
  record();
  module[steps[index++]]();
  setImmediate(() => {});
});
process.on("exit", () => {
  record();
  console.log(JSON.stringify(results));
});
`;

export const runStepsInNode = (
  path: string,
  steps: string[],
  environment: Record<string, string> = {},
): Record<string, boolean>[] =>
  JSON.parse(
    spawnSync(
      process.execPath,
      ["--input-type=module", "-e", DRIVER, pathToFileURL(path).href, ...steps],
      { encoding: "utf8", env: { ...process.env, ...environment } },
    ).stdout,
  );
