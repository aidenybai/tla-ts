import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { DETERMINISTIC_ARGUMENTS } from "./hosts";

interface NpmPackage {
  name: string;
  repository: string;
  commit: string;
}

export interface NpmRepository {
  packages: string[];
  repository: string;
  commit: string;
  directory: string;
}

interface FileResult {
  file: string;
  kind:
    | "pass"
    | "incomplete"
    | "unsupported"
    | "setup-failure"
    | "failure"
    | "crash"
    | "intractable";
  exit: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  note: string | undefined;
  source?: string;
}

interface CoverageNote {
  package: string;
  commit: string;
  file: string;
  kind: "incomplete" | "intractable";
  note: string;
  source: string;
}

const executeFile = promisify(execFile);

const NPM_MANIFEST = join(import.meta.dirname, "../npm-repositories.json");
const EXTRA_NPM_MANIFEST = join(import.meta.dirname, "../npm-extra-repositories.json");
const NPM_NOTES = join(import.meta.dirname, "../npm-notes.json");
const NPM_DIRECTORY = join(import.meta.dirname, "../.oracles/npm");

export const getNpmCoverageNotes = () => {
  const notes: unknown = JSON.parse(fileSystem.readFileSync(NPM_NOTES, "utf8"));
  if (!Array.isArray(notes)) throw new TlaConfigError(`Invalid npm coverage notes: ${NPM_NOTES}`);
  const byCommit = Map.groupBy(
    notes.filter((entry: unknown): entry is CoverageNote => {
      if (
        typeof entry !== "object" ||
        entry === null ||
        !("kind" in entry) ||
        !("package" in entry) ||
        typeof entry.package !== "string" ||
        !("commit" in entry) ||
        typeof entry.commit !== "string" ||
        !("file" in entry) ||
        typeof entry.file !== "string" ||
        !("note" in entry) ||
        typeof entry.note !== "string" ||
        !("source" in entry) ||
        typeof entry.source !== "string"
      ) {
        throw new TlaConfigError(`Invalid npm coverage note: ${NPM_NOTES}`);
      }
      return entry.kind === "incomplete" || entry.kind === "intractable";
    }),
    (entry) => entry.commit,
  );
  return (repository: NpmRepository) =>
    new Map(
      (byCommit.get(repository.commit) ?? [])
        .filter((entry) => repository.packages.includes(entry.package))
        .map((entry) => [entry.file, entry]),
    );
};

const isNpmPackage = (value: unknown): value is NpmPackage =>
  typeof value === "object" &&
  value !== null &&
  "name" in value &&
  typeof value.name === "string" &&
  /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(value.name) &&
  "repository" in value &&
  typeof value.repository === "string" &&
  /^https:\/\/github\.com\/[\w-]+\/[\w-][\w.-]*\.git$/.test(value.repository) &&
  "commit" in value &&
  typeof value.commit === "string" &&
  /^[a-f0-9]{40}$/.test(value.commit);

export const getNpmDirectory = (repository: string, commit: string) =>
  join(NPM_DIRECTORY, repository.slice("https://github.com/".length, -4), commit);

export const getNpmRepositories = (filter?: string, manifest = NPM_MANIFEST): NpmRepository[] => {
  const packages: unknown = JSON.parse(fileSystem.readFileSync(manifest, "utf8"));
  if (!Array.isArray(packages) || packages.length === 0 || !packages.every(isNpmPackage))
    throw new TlaConfigError(`Invalid npm corpus manifest: ${manifest}`);
  const names = new Set<string>();
  const repositories = new Map<string, NpmRepository>();
  for (const entry of packages) {
    if (names.has(entry.name)) throw new TlaConfigError(`Duplicate npm package: ${entry.name}`);
    names.add(entry.name);
    const key = `${entry.repository}#${entry.commit}`;
    const repository = repositories.get(key);
    if (repository !== undefined) {
      repository.packages.push(entry.name);
      continue;
    }
    repositories.set(key, {
      packages: [entry.name],
      repository: entry.repository,
      commit: entry.commit,
      directory: getNpmDirectory(entry.repository, entry.commit),
    });
  }
  const selected = [...repositories.values()].filter(
    (repository) => filter === undefined || repository.packages.some((name) => name === filter),
  );
  if (selected.length === 0) throw new TlaConfigError(`Unknown npm corpus package: ${filter}`);
  return selected;
};

export const getAllNpmRepositories = () => [
  ...getNpmRepositories(),
  ...getNpmRepositories(undefined, EXTRA_NPM_MANIFEST),
];

export const fetchNpmRepository = async (repository: NpmRepository) => {
  fileSystem.mkdirSync(repository.directory, { recursive: true });
  if (!fileSystem.existsSync(join(repository.directory, ".git"))) {
    await executeFile("git", ["init", "--quiet", repository.directory]);
    await executeFile("git", ["remote", "add", "origin", repository.repository], {
      cwd: repository.directory,
    });
  }
  const revision = fileSystem.existsSync(join(repository.directory, ".git/index"))
    ? await executeFile("git", ["rev-parse", "HEAD"], { cwd: repository.directory })
    : undefined;
  if (revision?.stdout.trim() !== repository.commit) {
    await executeFile("git", ["fetch", "--quiet", "--depth", "1", "origin", repository.commit], {
      cwd: repository.directory,
    });
    await executeFile("git", ["checkout", "--quiet", "--detach", repository.commit], {
      cwd: repository.directory,
    });
  }
  await executeFile("git", ["submodule", "update", "--init", "--recursive", "--depth", "1"], {
    cwd: repository.directory,
  });
};

export const getNpmFiles = async (repository: NpmRepository): Promise<string[]> => {
  if (!fileSystem.existsSync(join(repository.directory, ".git")))
    throw new TlaConfigError("Run `bun run --cwd packages/conformance fetch-npm` first.");
  const revision = await executeFile("git", ["rev-parse", "HEAD"], {
    cwd: repository.directory,
  });
  if (revision.stdout.trim() !== repository.commit)
    throw new TlaConfigError(`Wrong revision for ${repository.packages.join(", ")}`);
  const submodules = await executeFile("git", ["submodule", "status", "--recursive"], {
    cwd: repository.directory,
  });
  if (/^[-+U]/m.test(submodules.stdout))
    throw new TlaConfigError(
      `Missing or incorrect npm submodule revision. Run \`bun run --cwd packages/conformance fetch-npm\` first.\n${submodules.stdout.trim()}`,
    );
  await executeFile("git", ["diff", "--quiet", "--ignore-submodules=none", "HEAD", "--"], {
    cwd: repository.directory,
  });
  const files = await executeFile("git", ["ls-files", "--recurse-submodules", "-z"], {
    cwd: repository.directory,
    maxBuffer: 64 * 1024 * 1024,
  });
  return files.stdout
    .split("\0")
    .filter((path) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path))
    .sort();
};

export const NPM_CHECKER_ARGUMENTS = [
  "--stack-size=8000",
  join(import.meta.dirname, "../../tla-ts/dist/cli.js"),
  "-strictThrows",
  ...DETERMINISTIC_ARGUMENTS,
];

export const checkNpmFile = (directory: string, file: string, coverage?: CoverageNote) => {
  if (coverage?.kind === "intractable")
    return Promise.resolve<FileResult>({
      file,
      kind: coverage.kind,
      exit: null,
      signal: null,
      stdout: "",
      stderr: "",
      note: coverage.note,
      source: coverage.source,
    });
  const isWpt = file.startsWith("test/web-platform-tests/wpt/");
  if (/\.d\.[cm]?ts$/.test(file))
    return Promise.resolve<FileResult>({
      file,
      kind: "incomplete",
      exit: null,
      signal: null,
      stdout: "",
      stderr: "",
      note: `The npm corpus does not verify TypeScript declaration contracts.${isWpt ? " WPT browser harness and environment remain unverified." : ""}`,
    });
  return new Promise<FileResult>((resolve, reject) => {
    const child = spawn(process.execPath, [...NPM_CHECKER_ARGUMENTS, file], {
      cwd: directory,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (exit, signal) => {
      const text = Buffer.concat(stdout).toString();
      const error = Buffer.concat(stderr).toString();
      const lines = `${text}\n${error}`.split("\n");
      const nativeStripDiagnostic =
        /^(SyntaxError \[ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX\]: [^\n]+) \{\n  code: 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX'\n\}$/m.exec(
          error,
        )?.[1];
      const diagnostic =
        lines.find((line) => /tla-ts can't|tla-ts checks \d+ of/.test(line)) ??
        lines.find((line) => /^(?:Error\b|Tla\w*Error:)/.test(line)) ??
        nativeStripDiagnostic;
      const isUnsupportedTypeScript =
        nativeStripDiagnostic !== undefined ||
        /^TlaStrippingError: [^\n]*SyntaxError \[ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX\]:/m.test(
          error,
        ) ||
        /^TlaTypeScriptError: [^\n]* not supported in strip-only mode\b/m.test(error);
      const kind =
        exit === null
          ? "crash"
          : /tla-ts can't check any export|tla-ts checks \d+ of the \d+ functions/.test(text)
            ? "incomplete"
            : /\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ERR_UNSUPPORTED_DIR_IMPORT)\b/.test(
                  error,
                ) ||
                /^TlaTypeScriptError: (?:[^\n]+:\d+:\d+ )?(?:Cannot read file '.+'\.|File '.+' not found\.)$/m.test(
                  error,
                )
              ? "setup-failure"
              : isUnsupportedTypeScript || /tla-ts can't/.test(`${text}\n${error}`)
                ? "unsupported"
                : exit !== 0
                  ? "failure"
                  : "pass";
      const note =
        signal !== null
          ? `The checker exited on ${signal}.`
          : (diagnostic ?? (exit === 0 ? undefined : `The checker exited with code ${exit}.`));
      const coverageGap = kind === "pass" && coverage?.kind === "incomplete" ? coverage : undefined;
      resolve({
        file,
        kind: kind === "pass" && (isWpt || coverageGap !== undefined) ? "incomplete" : kind,
        exit,
        signal,
        stdout: text,
        stderr: error,
        note: isWpt
          ? `${note === undefined ? "" : `${note} `}Standalone Node model result: ${kind}. WPT browser harness and environment remain unverified.`
          : coverageGap === undefined
            ? note
            : `Standalone Node model result: pass. ${coverageGap.note}`,
        ...(coverageGap === undefined ? {} : { source: coverageGap.source }),
      });
    });
  });
};
