import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll } from "vite-plus/test";
import { parseModule } from "../../src/parser";
import { DIST_CLI } from "./cli-harness";

export const FIXTURES = join(import.meta.dirname, "../fixtures/typescript/cli");

export const SOURCE_CLI = join(import.meta.dirname, "../../src/cli.ts");

const copies: string[] = [];

afterAll(() => {
  for (const copy of copies) rmSync(copy, { recursive: true, force: true });
});

export const copyFixtures = (directory: string) => {
  const copy = mkdtempSync(join(tmpdir(), "tla-ts-typescript-"));
  copies.push(copy);
  cpSync(join(FIXTURES, directory), copy, { recursive: true });
  return copy;
};

export const runCli = (
  directory: string,
  args: string[],
  environment: Record<string, string> = {},
) =>
  spawnSync(process.execPath, [DIST_CLI, ...args], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, ...environment },
  });

export const getExit = (result: ReturnType<typeof runCli>) => [
  result.status,
  result.stderr
    .replace(/(?:\n {4}at [^\n]*?)+( \{)?(?=\n)/g, "$1")
    .replace(/\nNode\.js v[\d.]+\n$/, "\nNode.js\n"),
];

export const runNode = (directory: string, file: string) =>
  spawnSync(process.execPath, [file], { cwd: directory, encoding: "utf8" });

const JSX_HOOKS = `import { createRequire, registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const ts = createRequire(${JSON.stringify(join(import.meta.dirname, "../../package.json"))})("@typescript/typescript6");
const getType = (directory) => existsSync(join(directory, "package.json"))
  ? JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).type
  : dirname(directory) === directory ? undefined : getType(dirname(directory));
registerHooks({
  load: (url, context, next) => {
    if (!/\\.[jt]sx$/.test(url)) return next(url, context);
    const path = fileURLToPath(url);
    const config = ts.findConfigFile(dirname(path), ts.sys.fileExists);
    const project = config && ts.getParsedCommandLineOfConfigFile(config, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
    const options = project?.fileNames.includes(path) ? project.options : { jsx: ts.JsxEmit.ReactJSX };
    const source = ts.transpileModule(readFileSync(path, "utf8"), { fileName: path, compilerOptions: { ...options, noEmit: false } }).outputText;
    const type = getType(dirname(path));
    const isModule = type === undefined ? ts.isExternalModule(ts.createSourceFile(path, source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS)) : type === "module";
    return { format: isModule ? "module" : "commonjs", source, shortCircuit: true };
  },
});`;

export const runNodeOnJsx = (directory: string, file: string) =>
  spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(JSX_HOOKS)}`, file],
    { cwd: directory, encoding: "utf8" },
  );

const BABEL_HOOKS = `import { createRequire, registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
registerHooks({
  load: (url, context, next) => {
    if (!url.endsWith(".tsx")) return next(url, context);
    const path = fileURLToPath(url);
    const source = createRequire(path)("@babel/core").transformSync(readFileSync(path, "utf8"), { filename: path }).code;
    return { format: "module", source, shortCircuit: true };
  },
});`;

export const runNodeOnBabel = (directory: string, file: string) =>
  spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(BABEL_HOOKS)}`, file],
    { cwd: directory, encoding: "utf8" },
  );

export const getFrame = (stdout: string) => {
  const found = /^(---- MODULE Frame ----\n[\s\S]*?\n====)\n([\s\S]*?)\nTLC2 Version/m.exec(stdout);
  if (found === null) throw new Error("no frame");
  const next = parseModule(found[1]).definitions.find((definition) => definition.name === "Next");
  const body = next?.kind === "Operator" ? next.body : undefined;
  const call = body?.kind === "Exists" ? body.body : body;
  const values = (body?.kind === "Exists" ? body.bounds : []).map((bound) =>
    bound.set.kind === "SetEnumeration"
      ? bound.set.elements.map((element) => (element.kind === "String" ? element.value : null))
      : [],
  );
  return {
    step: call?.kind === "Apply" ? call.operator : call?.kind === "Identifier" ? call.name : "",
    values,
    check: found[2].trim().split(/\s+/).at(-1) ?? "",
  };
};

export const isViolatedInNode = (
  directory: string,
  file: string,
  depth: number,
  stdout: string,
) => {
  const frame = getFrame(stdout);
  const script = `
    const frame = ${JSON.stringify(frame)};
    const url = ${JSON.stringify(pathToFileURL(join(directory, file)).href)};
    const argumentLists = frame.values.reduce(
      (lists, values) => lists.flatMap((list) => values.map((value) => [...list, value])),
      [[]],
    );
    let fresh = 0;
    const isViolated = async (calls) => {
      const module = await import(url + "?" + fresh++);
      calls.forEach((list) => module[frame.step](...list));
      return module[frame.check]() === false;
    };
    const search = async (calls) =>
      (await isViolated(calls)) ||
      (calls.length < ${depth} &&
        (await argumentLists.reduce(
          async (found, list) => (await found) || search([...calls, list]),
          Promise.resolve(false),
        )));
    console.log(await search([]));`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: directory,
    encoding: "utf8",
  });
  return result.stdout.trim();
};
