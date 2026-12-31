import { ScriptTarget } from "tsrs/ast";
import type { ProjectReference } from "tsrs/proto";
import { DiagnosticCategory } from "tsrs/sync";
import { getParentDirectory, isRootDirectory } from "../paths";
import { createDiagnostic, type Diagnostic } from "./diagnostics";
import { createSourceFile } from "./program";
import { getFileHost, type ResolutionHost } from "./resolution";
import { getHostPaths, getRemotePath, isSharePath } from "./remote-paths";
import type { FileEntries, Session } from "./session";

interface ConfigHost extends ResolutionHost {
  readDirectory: (path: string) => readonly string[];
  onUnRecoverableConfigFileDiagnostic: (diagnostic: Diagnostic) => void;
}

const CANNOT_READ_FILE = 5083;

const getChildPath = (directory: string, name: string) => `${directory.replace(/\/$/, "")}/${name}`;

const getEntries = (host: ConfigHost, directory: string): FileEntries => {
  const files = new Set<string>();
  const directories = new Set<string>();
  const start = getChildPath(directory, "").length;
  for (const path of host.readDirectory(directory)) {
    const end = path.indexOf("/", start);
    if (end === -1) files.add(path.slice(start));
    else directories.add(path.slice(start, end));
  }
  return { files: [...files], directories: [...directories] };
};

export const parseConfigFile = (
  session: Session,
  configPath: string,
  host: ConfigHost,
  isDisk: boolean,
) => {
  if (!host.fileExists(configPath)) {
    host.onUnRecoverableConfigFileDiagnostic({
      file: undefined,
      start: undefined,
      length: undefined,
      category: DiagnosticCategory.Error,
      code: CANNOT_READ_FILE,
      messageText: `Cannot read file '${configPath}'.`,
      relatedInformation: undefined,
    });
    return undefined;
  }
  const files = {
    ...getFileHost(host),
    getAccessibleEntries: (directory: string) => getEntries(host, directory),
  };
  const parsed = getHostPaths(
    session.runWithHost(isDisk && !isSharePath(configPath) ? undefined : files, () =>
      session.ask("parseConfigFile", { file: getRemotePath(configPath) }),
    ),
  );
  const options = { ...parsed.options, configFilePath: configPath };
  return {
    options,
    fileNames: parsed.fileNames,
    projectReferences: parsed.projectReferences,
    raw: parsed.raw,
    errors: parsed.errors.map((data) =>
      createDiagnostic(data, (name) =>
        createSourceFile(session, name, host.readFile(name) ?? "", ScriptTarget.JSON),
      ),
    ),
  };
};

export const findConfigFile = (
  directory: string,
  fileExists: (path: string) => boolean,
  name = "tsconfig.json",
): string | undefined => {
  const path = getChildPath(directory, name);
  return fileExists(path)
    ? path
    : isRootDirectory(directory) || directory === ""
      ? undefined
      : findConfigFile(getParentDirectory(directory), fileExists, name);
};

export const resolveProjectReferencePath = (reference: ProjectReference) =>
  reference.path.endsWith(".json") ? reference.path : getChildPath(reference.path, "tsconfig.json");
