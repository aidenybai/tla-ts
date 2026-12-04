import { execFile, spawn } from "node:child_process";
import { tmpdir } from "node:os";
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
  kind: "pass" | "incomplete" | "unsupported" | "setup-failure" | "failure" | "crash";
  exit: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  note: string | undefined;
}

const executeFile = promisify(execFile);

const NPM_MANIFEST = join(import.meta.dirname, "../npm-repositories.json");
const NPM_DIRECTORY = join(import.meta.dirname, "../.oracles/npm");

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
      directory: join(
        NPM_DIRECTORY,
        entry.repository.slice("https://github.com/".length, -4),
        entry.commit,
      ),
    });
  }
  const selected = [...repositories.values()].filter(
    (repository) => filter === undefined || repository.packages.some((name) => name === filter),
  );
  if (selected.length === 0) throw new TlaConfigError(`Unknown npm corpus package: ${filter}`);
  return selected;
};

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
    throw new TlaConfigError("Run `pnpm --filter @tla-ts/conformance fetch-npm` first.");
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
      `Missing or incorrect npm submodule revision. Run \`pnpm --filter @tla-ts/conformance fetch-npm\` first.\n${submodules.stdout.trim()}`,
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

const DECLARATION_RESULT = {
  kind: "incomplete",
  exit: null,
  signal: null,
  stdout: "",
  stderr: "",
  note: "The npm corpus does not verify TypeScript declaration contracts.",
} as const;

const isDeclaration = (file: string) => /\.d\.[cm]?ts$/.test(file);

const getFileResult = (
  file: string,
  exit: number | null,
  signal: string | null,
  text: string,
  error: string,
): FileResult => {
  const lines = `${text}\n${error}`.split("\n");
  const diagnostic =
    lines.find((line) => /tla-ts can't|tla-ts checks \d+ of/.test(line)) ??
    lines.find((line) => /^(?:Error\b|Tla\w*Error:)/.test(line));
  return {
    file,
    kind:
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
            : /tla-ts can't/.test(`${text}\n${error}`)
              ? "unsupported"
              : exit !== 0
                ? "failure"
                : "pass",
    exit,
    signal,
    stdout: text,
    stderr: error,
    note:
      signal !== null
        ? `The checker exited on ${signal}.`
        : (diagnostic ?? (exit === 0 ? undefined : `The checker exited with code ${exit}.`)),
  };
};

const runChecker = (directory: string, args: readonly string[]) =>
  new Promise<{ exit: number | null; signal: string | null; stdout: string; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--stack-size=8000",
          join(import.meta.dirname, "../../tla-ts/dist/cli.js"),
          "-strictThrows",
          ...DETERMINISTIC_ARGUMENTS,
          ...args,
        ],
        { cwd: directory, stdio: ["ignore", "pipe", "pipe"] },
      );
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.on("error", reject);
      child.on("close", (exit, signal) =>
        resolve({
          exit,
          signal,
          stdout: Buffer.concat(stdout).toString(),
          stderr: Buffer.concat(stderr).toString(),
        }),
      );
    },
  );

export const checkNpmFile = async (directory: string, file: string): Promise<FileResult> => {
  if (isDeclaration(file)) return { file, ...DECLARATION_RESULT };
  const run = await runChecker(directory, [file]);
  return getFileResult(file, run.exit, run.signal, run.stdout, run.stderr);
};

const isTranscript = (value: unknown): value is { stdout: string; stderr: string; exit: number } =>
  typeof value === "object" &&
  value !== null &&
  "stdout" in value &&
  typeof value.stdout === "string" &&
  "stderr" in value &&
  typeof value.stderr === "string" &&
  "exit" in value &&
  typeof value.exit === "number";

export const checkNpmFiles = async (directory: string, files: readonly string[]) => {
  const checked = files.filter((file) => !isDeclaration(file));
  const transcripts = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-"));
  try {
    if (checked.length > 0) await runChecker(directory, [...checked, "-transcripts", transcripts]);
    const results: FileResult[] = [];
    for (const file of files) {
      const path = join(transcripts, `${checked.indexOf(file)}.json`);
      const transcript: unknown =
        !isDeclaration(file) && fileSystem.existsSync(path)
          ? JSON.parse(fileSystem.readFileSync(path, "utf8"))
          : undefined;
      results.push(
        isTranscript(transcript)
          ? getFileResult(file, transcript.exit, null, transcript.stdout, transcript.stderr)
          : await checkNpmFile(directory, file),
      );
    }
    return results;
  } finally {
    fileSystem.rmSync(transcripts, { recursive: true, force: true });
  }
};
