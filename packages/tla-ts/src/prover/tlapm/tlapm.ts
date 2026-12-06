import { TlaProverError, TlaUnsupportedError } from "../../errors";

// Loaded at runtime so browser bundles leave them out. prove loads this module only in Node and Bun.
const childProcess = process.getBuiltinModule("node:child_process");
const fileSystem = process.getBuiltinModule("node:fs");
const operatingSystem = process.getBuiltinModule("node:os");
const path = process.getBuiltinModule("node:path");

export type TlapmResult =
  | { status: "proved"; prover: string }
  | { status: "trivial" }
  | { status: "failed"; reason: string };

export interface TlapmHost {
  environment: NodeJS.ProcessEnv;
  temporaryDirectory: string;
}

interface TlapmOptions {
  host?: TlapmHost;
  signal?: AbortSignal;
  onResult?: (id: number, result: TlapmResult) => void;
}

export const getTlapmPaths = (environment: NodeJS.ProcessEnv) =>
  (environment.PATH ?? "")
    .split(path.delimiter)
    .map((directory) => path.join(directory, "tlapm"))
    .filter((tlapm) => fileSystem.existsSync(tlapm));

const MESSAGE_END = "@!!END";

const parseToolboxMessages = (text: string) =>
  text
    .split("@!!BEGIN\n")
    .slice(1)
    .flatMap((block) => {
      const end = block.indexOf(MESSAGE_END);
      if (end === -1) return [];
      const fields = new Map<string, string>();
      for (const line of block.slice(0, end).split(/\n(?=@!!)/)) {
        const separator = line.indexOf(":");
        fields.set(line.slice(3, separator), line.slice(separator + 1).replace(/\n$/, ""));
      }
      return [fields];
    });

const getResult = (fields: Map<string, string>): TlapmResult | undefined => {
  const status = fields.get("status");
  if (status === "proved") return { status, prover: fields.get("prover") ?? "" };
  if (status === "trivial") return { status };
  if (status === "failed" || status === "interrupted")
    return { status: "failed", reason: fields.get("reason") || status };
  return undefined;
};

export const proveWithTlapm = async (
  name: string,
  modules: Map<string, string>,
  options: TlapmOptions,
) => {
  const environment = options.host?.environment ?? process.env;
  const tlapm = getTlapmPaths(environment)[0];
  if (tlapm === undefined)
    throw new TlaUnsupportedError("The tlapm backend needs tlapm on your PATH.");
  const directory = fileSystem.mkdtempSync(
    path.join(options.host?.temporaryDirectory ?? operatingSystem.tmpdir(), "tla-ts-"),
  );
  for (const [moduleName, source] of modules)
    fileSystem.writeFileSync(path.join(directory, `${moduleName}.tla`), source);
  const results = new Map<number, TlapmResult>();
  const child = childProcess.spawn(
    tlapm,
    ["--toolbox", "0", "0", "--cache-dir", path.join(directory, ".tlacache"), `${name}.tla`],
    { cwd: directory, env: environment, stdio: ["ignore", "ignore", "pipe"] },
  );
  const kill = () => child.kill();
  options.signal?.addEventListener("abort", kill);
  let unparsed = "";
  child.stderr.on("data", (chunk: Buffer) => {
    const text = unparsed + chunk.toString("utf8");
    const end = text.lastIndexOf(MESSAGE_END);
    const parsedLength = end === -1 ? 0 : end + MESSAGE_END.length;
    unparsed = text.slice(parsedLength);
    for (const fields of parseToolboxMessages(text.slice(0, parsedLength))) {
      const result = getResult(fields);
      const id = Number(fields.get("id"));
      if (fields.get("type") !== "obligation" || !result) continue;
      results.set(id, result);
      options.onResult?.(id, result);
    }
  });
  const failure = await new Promise<Error | undefined>((resolve) => {
    child.on("error", resolve);
    child.on("close", () => resolve(undefined));
  });
  options.signal?.removeEventListener("abort", kill);
  fileSystem.rmSync(directory, { recursive: true, force: true });
  options.signal?.throwIfAborted();
  if (failure) throw new TlaProverError(failure.message, failure);
  return results;
};
