import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export type Mode = "production" | "development";

interface Step {
  op?: string;
}

interface SessionBase {
  id: string;
  area: string;
  digests: Record<Mode, string>;
}

export type Session = SessionBase &
  ({ kind: "steps"; steps: Step[] } | { kind: "cases"; cases: Step[][] });

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const SUITE = join(PACKAGE_DIRECTORY, "tests/fixtures/react-conformance");
const CLI = join(PACKAGE_DIRECTORY, "dist/cli.js");

const REACT_CONSOLE = "const console = { error() {}, warn() {} };\n";

const HOST_PROBES: readonly (readonly [string, string])[] = [
  ['"string" === typeof sample.stack', "false"],
  ["throw Error();", 'throw { stack: "" };'],
  ["root = getCurrentTime();", "root = 0;"],
];

export const readSessions = (): Session[] =>
  JSON.parse(readFileSync(join(SUITE, "sessions.json"), "utf8"));

export const createSuite = () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-conformance-"));
  cpSync(SUITE, directory, { recursive: true });
  const reconciler = realpathSync(join(PACKAGE_DIRECTORY, "node_modules/react-reconciler"));
  for (const name of ["react", "react-reconciler", "scheduler"]) {
    cpSync(realpathSync(join(dirname(reconciler), name)), join(directory, "node_modules", name), {
      recursive: true,
      filter: (path) => !path.endsWith("/node_modules"),
    });
  }
  writeFileSync(
    join(directory, "node_modules/scheduler/index.js"),
    'module.exports = require("./unstable_mock.js");\n',
  );
  for (const mode of ["production", "development"]) {
    const bundle = join(directory, `node_modules/react-reconciler/cjs/react-reconciler.${mode}.js`);
    writeFileSync(
      bundle,
      HOST_PROBES.reduce(
        (text, probe) => text.replaceAll(probe[0], probe[1]),
        `${REACT_CONSOLE}${readFileSync(bundle, "utf8")}`,
      ),
    );
  }
  mkdirSync(join(directory, "sessions"));
  return directory;
};

export const removeSuite = (directory: string) => rmSync(directory, { recursive: true });

export const writeSession = (directory: string, session: Session) => {
  const path = join(directory, "sessions", `${session.id}.mjs`);
  writeFileSync(
    path,
    `import { createDriver } from "../drivers/${session.area}.mjs";
import { runSession } from "../run-session.mjs";
const trace = await runSession(${JSON.stringify(session)}, createDriver);
throw new Error("TRACE " + JSON.stringify(trace));
`,
  );
  return path;
};

export const runSession = (path: string, engine: "node" | "tla-ts", mode: Mode) =>
  new Promise<{ digest?: string; output: string }>((resolve, reject) => {
    const outputPath = `${path}.${engine}.log`;
    const file = openSync(outputPath, "w");
    const child = spawn(process.execPath, engine === "node" ? [path] : [CLI, path], {
      env: { ...process.env, NODE_ENV: mode },
      stdio: ["ignore", file, file],
    });
    closeSync(file);
    child.on("error", reject);
    child.on("close", () => {
      const output = readFileSync(outputPath, "utf8");
      const trace = /^Error: TRACE (.*)$/m.exec(output)?.[1];
      resolve({
        digest: trace === undefined ? undefined : createHash("sha256").update(trace).digest("hex"),
        output,
      });
    });
  });
