import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CompileRequest } from "../src/lib/js-tla-worker";

const WEBSITE_URL = new URL("../", import.meta.url);
const PROGRAM_PATHS = [
  "./src/examples/*.{ts,tsx}",
  "../tla-ts/tests/fixtures/typescript/examples/two-phase/*.ts",
];

export const getProgramPaths = () =>
  globSync(PROGRAM_PATHS, { cwd: fileURLToPath(WEBSITE_URL) }).map((path) =>
    fileURLToPath(new URL(path, WEBSITE_URL)),
  );

export const getFileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const readProgram = (path: string): CompileRequest => ({
  source: readFileSync(path, "utf8").trim(),
  fileName: getFileName(path),
});
