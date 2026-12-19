import { TlaTypeScriptError } from "../errors";
import type { ProgramSystem } from "./system";

interface BabelOptions {
  filename: string;
  cwd: string;
}

interface BabelCore {
  loadPartialConfig: (options: BabelOptions) => { hasFilesystemConfig: () => boolean } | null;
  transformSync: (code: string, options: BabelOptions) => { code: string };
}

export const compileWithBabel = (path: string, text: string, system: ProgramSystem) => {
  const stop = `tla-ts can't run ${path}, whose tsconfig.json leaves its JSX for another tool to compile`;
  const nodeModule = system.isHost
    ? globalThis.process?.getBuiltinModule?.("node:module")
    : undefined;
  if (nodeModule === undefined) {
    throw new TlaTypeScriptError(`${stop}, without Node's file system to find its Babel config`);
  }
  const filename = system.resolvePath(path);
  const requireFrom = nodeModule.createRequire(filename);
  let corePath: string | undefined;
  try {
    corePath = requireFrom.resolve("@babel/core");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "MODULE_NOT_FOUND")) {
      throw error;
    }
  }
  if (corePath === undefined) {
    throw new TlaTypeScriptError(`${stop}, and Node finds no @babel/core from it`);
  }
  const babel: BabelCore = requireFrom(corePath);
  const options = { filename, cwd: system.getCurrentDirectory() };
  const runBabel = <Result>(step: () => Result) => {
    try {
      return step();
    } catch (error) {
      throw new TlaTypeScriptError(`${stop}, and Babel stops with ${String(error)}`);
    }
  };
  if (runBabel(() => babel.loadPartialConfig(options))?.hasFilesystemConfig() !== true) {
    throw new TlaTypeScriptError(`${stop}, and no Babel config applies to it`);
  }
  return runBabel(() => babel.transformSync(text, options)).code;
};
