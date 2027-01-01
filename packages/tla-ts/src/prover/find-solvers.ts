import { delimiter, dirname, join } from "node:path";
import { fileSystem } from "../file-system";
import { SOLVERS, type Solver, type SolverLookup, type SolverLookups } from "./backends";

const EXECUTABLE_SUFFIX = process.platform === "win32" ? ".exe" : "";

const isExecutable = (path: string) => {
  try {
    fileSystem.accessSync(path, fileSystem.constants.X_OK);
    return fileSystem.statSync(path).isFile();
  } catch {
    // HACK: a path that can't be read or run is no solver, whatever the error
    return false;
  }
};

const getPathDirectories = (environment: NodeJS.ProcessEnv) =>
  (environment.PATH ?? "").split(delimiter).filter((directory) => directory !== "");

const findTlapmPaths = (environment: NodeJS.ProcessEnv) =>
  getPathDirectories(environment)
    .map((directory) => join(directory, `tlapm${EXECUTABLE_SUFFIX}`))
    .filter(isExecutable);

export const findTlapm = (environment: NodeJS.ProcessEnv) => findTlapmPaths(environment).at(0);

export const findTlapsDirectories = (environment: NodeJS.ProcessEnv) =>
  findTlapmPaths(environment).map((tlapm) =>
    join(dirname(dirname(fileSystem.realpathSync(tlapm))), "lib/tlapm"),
  );

export const findSolvers = (environment: NodeJS.ProcessEnv): SolverLookups => {
  const backends = findTlapsDirectories(environment).map((directory) =>
    join(directory, "backends"),
  );
  // tlapm looks in its own backends/bin before the PATH.
  const directories = [
    ...backends.map((directory) => join(directory, "bin")),
    ...getPathDirectories(environment),
  ];
  const find = (solver: Solver): SolverLookup => {
    const paths: string[] = [];
    for (const command of SOLVERS[solver].commands) {
      const searched = command.executable.includes("/") ? backends : directories;
      const path = searched
        .map((directory) => join(directory, `${command.executable}${EXECUTABLE_SUFFIX}`))
        .find(isExecutable);
      if (path === undefined)
        return {
          kind: "missing",
          solver,
          executable: command.executable,
          searchPath: searched.join(delimiter),
        };
      paths.push(path);
    }
    return { kind: "installed", solver, paths };
  };
  return {
    z3: find("z3"),
    cvc5: find("cvc5"),
    verit: find("verit"),
    yices: find("yices"),
    zenon: find("zenon"),
    isabelle: find("isabelle"),
    ls4: find("ls4"),
    spass: find("spass"),
    tptp: find("tptp"),
    zipper: find("zipper"),
  };
};
