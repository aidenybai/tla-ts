import { fileSystem } from "../file-system";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setFlagsFromString } from "node:v8";
import type { CheckOptions, ModuleOperator, CheckStatus } from "../check";
import { parseConfig } from "../config";
import {
  TlaConfigError,
  TlaError,
  TlaEvaluationError,
  TlaFeatureUnsupportedError,
  TlaFileError,
  TlaMissingCheckpointError,
  TlaOutOfMemoryError,
  TlaStackLimitError,
  TlaStackOverflowError,
  TlaSyntaxError,
  createStackOverflowError,
  getUnexpectedException,
  isStackOverflow,
  STACK_OVERFLOW_MESSAGE,
  TlaSanyFatalError,
} from "../errors";
import { EXIT_STATUS, setExitCode } from "../exit-codes";
import { trimJava } from "../java-string";
import { check } from "../parallel";
import { extractModule, getMonolithSection, parseModule } from "../parser";
import { CHECK_STACK_MB } from "../worker";
import {
  checkHeldBack,
  checkSharedGroups,
  getSharedGroup,
  SHARED_PROGRAM_BUDGET,
} from "./shared-groups";
import type { CliSettings } from "../search";
import { getDotHeader, type StateDump } from "../state-graph";
import {
  getSanyStandardModules,
  SANY_174_STANDARD_MODULES,
  SANY_STANDARD_MODULES,
} from "../sany/modules";
import { getSanyReport, type SanyModuleOrigin } from "../sany/report";
import { getTlcFingerprint } from "../tlc/fingerprint";
import type { TlcVersion } from "../tlc/version";
import {
  createMessagePrinter,
  formatTlcDate,
  formatNestedMessage,
  formatTlcDuration,
  MESSAGE_CODE,
  MESSAGE_LEVEL,
  type MessagePrinter,
  OUT_OF_MEMORY_MESSAGE,
  zeroPad,
} from "../tlc/messages";
import { getRuntimeInvariants } from "./runtime-invariants";
import {
  drawSeeds,
  parseTlcArguments,
  type SeededArguments,
  type TlcArguments,
} from "./tlc-arguments";
import {
  getClassPath,
  printCheckProgress,
  printCommandLineError,
  printDepthFirst,
  printResult,
  printSimulation,
  printStartupBanner,
  printWelcome,
  type Timing,
} from "./tlc-output";
import { getTlcUsage } from "./tlc-usage";
import {
  createModuleLoader,
  findModuleFile,
  getInputPaths,
  getJavaPath,
  getToolsJar,
  getStandardModulesUrl,
  getTopLevelExitCode,
  printError,
  printMissingFile,
  printMissingFile174,
  reportErrors,
  isProgramPath,
  reportMissingModules174,
  resolveModulePath,
  toLibraryPath,
  type JavaProperties,
} from "./shared";
import type { CompiledInput } from "./typescript";

const EXIT_CODES: Record<CheckStatus, number> = {
  success: EXIT_STATUS.success,
  "assumption-violation": EXIT_STATUS.assumptionViolation,
  deadlock: EXIT_STATUS.deadlock,
  "invariant-violation": EXIT_STATUS.safetyViolation,
  "property-violation": EXIT_STATUS.safetyViolation,
  "liveness-violation": EXIT_STATUS.livenessViolation,
  "postcondition-violation": EXIT_STATUS.assumptionViolation,
  "periodic-violation": EXIT_STATUS.assumptionViolation,
  error: EXIT_STATUS.error,
};

const getDumpPath = (path: string, extension: string) =>
  path.endsWith(extension) ? path : `${path}${extension}`;

const getStateDump = (values: string[], isDiffTrace: boolean): StateDump => {
  if (values.length === 1) return { path: getDumpPath(values[0], ".dump") };
  const format = values[0].toLowerCase();
  return {
    path: getDumpPath(values[1], ".dot"),
    dot: true,
    colorize: format.includes("colorize"),
    actionLabels: format.includes("actionlabels"),
    snapshot: format.includes("snapshot"),
    constrained: format.includes("constrained"),
    stuttering: format.includes("stuttering"),
    strict: format.includes("strict"),
    isDiffTrace,
  };
};

// Deviation from TLC: Java names the directory by a random unsigned long, and tla-ts by what the directory holds, so that each run of a spec prints the same files.
const getTemporaryName = (contents: string) => getTlcFingerprint([contents]).toString();

// TLC creates the metadir before it parses, and prints the real path of each file it extracts there.
const getRealPath = (path: string) => {
  let existing = resolve(path);
  while (!fileSystem.existsSync(existing)) existing = dirname(existing);
  return join(fileSystem.realpathSync(existing), relative(existing, resolve(path)));
};

const getLocatedPath = (path: string) =>
  getJavaPath(isAbsolute(path) ? path : `${process.cwd()}/${path}`);

// java.net.URI quotes ASCII outside a path's legal characters, and non-ASCII spaces and controls, as UTF-8.
const getFileUri = (path: string) =>
  `file:${path.replace(/[^\w\-.!~*'():@&=+$,;/\P{ASCII}]|[\p{Cc}\p{Z}]/gu, (character) => encodeURIComponent(character))}`;

const getLibraryDirectoryName = (specPath: string) => `tlc-${getTemporaryName(resolve(specPath))}`;

const createFileDescriber = (
  specPath: string,
  directories: string[],
  java: JavaProperties,
  temporary: string,
  metadir: string | undefined,
  version: TlcVersion,
) => {
  const temporaryDirectory = getRealPath(temporary);
  const libraryDirectory = join(temporaryDirectory, getLibraryDirectoryName(specPath));
  const jar = getToolsJar(java);
  const rootName = basename(specPath, ".tla");
  const rootPath = getLocatedPath(specPath);
  const describeLocatedFile = (path: string) => {
    const realPath = fileSystem.realpathSync(path);
    return realPath === path || version === "1.7.4"
      ? realPath
      : `${realPath} (${getFileUri(path)})`;
  };
  return (name: string, origin: SanyModuleOrigin) => {
    const fileName = `${name}.tla`;
    if (origin === "file") {
      return describeLocatedFile(
        name === rootName
          ? rootPath
          : getLocatedPath(findModuleFile(directories, name) ?? specPath),
      );
    }
    if (version === "1.7.4") return join(temporaryDirectory, fileName);
    if (origin === "root file") {
      const directory = metadir === undefined ? temporaryDirectory : getRealPath(metadir);
      const root = fileSystem.realpathSync(specPath);
      return `${join(directory, getTemporaryName(`${root} ${name}`), fileName)} (${rootPath})`;
    }
    const copy = join(libraryDirectory, fileName);
    return jar === undefined ? copy : `${copy} (${getStandardModulesUrl(jar)}${fileName})`;
  };
};

// Java's \s matches only ASCII whitespace.
const getEmbeddedConfig = (contents: string, name: string) => {
  const marker = new RegExp(
    `^-{4,}[ \\t\\v\\f]*CONFIG[ \\t\\v\\f]+${name.replace(/\W/g, "\\$&")}[ \\t\\v\\f]*-{4,}$`,
  );
  const section = getMonolithSection(contents, (line) => marker.test(line));
  return `${trimJava(section?.lines.slice(1, section.isEnded ? -1 : undefined).join("\n") ?? "")}\n`;
};

const getJavaParent = (path: string) => {
  const normalized = getJavaPath(path);
  const separator = normalized.lastIndexOf("/");
  return separator === -1 ? "." : normalized.slice(0, Math.max(separator, 1));
};

const resolveJavaPath = (directory: string, name: string) =>
  directory.endsWith("/") ? `${directory}${name}` : `${directory}/${name}`;

const getTraceSpecLocation = (
  args: TlcArguments,
  version: TlcVersion,
  mainFile: string,
  startTime: number,
) => {
  const isGenerated =
    version !== "1.7.4" &&
    (args.isTraceSpecForced ||
      (!args.isTraceSpecDisabled &&
        !args.isTool &&
        !args.isContinued &&
        !basename(mainFile).includes("_TTrace")));
  if (!isGenerated) return undefined;
  const output = args.traceSpecPath;
  const module = `${basename(mainFile)}_TTrace_${Math.floor(startTime / 1000)}`;
  const location =
    output === undefined
      ? { directory: getJavaParent(mainFile), module }
      : output.toLowerCase().endsWith(".tla")
        ? { directory: getJavaParent(output), module: basename(output).replace(/\.tla$/, "") }
        : { directory: getJavaPath(output), module };
  return {
    ...location,
    traceFile: args.isTraceBinaryDisabled
      ? undefined
      : resolveJavaPath(location.directory, `${location.module}.bin`),
  };
};

const JAVA_FILE_ERRORS: Record<string, string> = {
  ENOENT: "No such file or directory",
  ENOTDIR: "Not a directory",
  EISDIR: "Is a directory",
  EACCES: "Permission denied",
};

const getErrorCode = (error: unknown) =>
  error instanceof Error && "code" in error ? String(error.code) : undefined;

const toJavaFileError = (path: string, error: unknown) => {
  const code = getErrorCode(error);
  const reason = code === undefined ? undefined : JAVA_FILE_ERRORS[code];
  return code === undefined || reason === undefined ? error : new TlaFileError(path, code, reason);
};

const readJavaFile = (path: string) => {
  try {
    return fileSystem.readFileSync(path);
  } catch (error) {
    if (getErrorCode(error) === "ENOENT") return undefined;
    throw toJavaFileError(path, error);
  }
};

const writeJavaFile = (path: string, content: string | Uint8Array) => {
  try {
    fileSystem.writeFileSync(path, content);
  } catch (error) {
    throw toJavaFileError(path, error);
  }
};

// Java's File#mkdirs reports a failure only through its result, which TLC ignores.
const makeJavaDirectory = (path: string) => {
  try {
    fileSystem.mkdirSync(path, { recursive: true });
  } catch {}
};

const createMetadir = (args: TlcArguments) => {
  const now = new Date();
  const name = `${zeroPad(now.getFullYear() % 100)}-${zeroPad(now.getMonth() + 1)}-${zeroPad(now.getDate())}-${zeroPad(now.getHours())}-${zeroPad(now.getMinutes())}-${zeroPad(now.getSeconds())}.${zeroPad(now.getMilliseconds(), 3)}`;
  const directory = join(args.metadir ?? "states", name);
  fileSystem.mkdirSync(directory, { recursive: true });
  return directory;
};

const checkSpec = async (
  specPath: string,
  args: SeededArguments,
  dump: StateDump | undefined,
  java: JavaProperties,
  printer: MessagePrinter,
  compiled?: CompiledInput,
) => {
  const livenessCheck = args.livenessCheck;
  const version = printer.version;
  printWelcome(printer);
  const temporary = java.temporaryDirectory ?? tmpdir();
  // Deviation from TLC: FilenameToStream.java:185 prints this and returns null, so TLC fails with an NPE at the first standard module, where tla-ts reads its own copy and checks the spec.
  if (version !== "1.7.4" && !fileSystem.existsSync(temporary)) {
    console.error(
      `java.nio.file.NoSuchFileException: ${getJavaPath(`${temporary}/${getLibraryDirectoryName(specPath)}`)}`,
    );
  }
  const recoverDirectory = args.recoverDirectory;
  if (recoverDirectory !== undefined) {
    throw fileSystem.existsSync(join(recoverDirectory, "vars.chkpt"))
      ? new TlaFeatureUnsupportedError(
          `tla-ts can't recover a model check from the checkpoint in ${recoverDirectory}.`,
        )
      : new TlaMissingCheckpointError(recoverDirectory);
  }
  if (args.isCheckpointRequested) {
    throw new TlaFeatureUnsupportedError("tla-ts doesn't write checkpoints.");
  }
  printStartupBanner(printer, args);
  const configPath = args.configPath ?? specPath.replace(/\.tla$/, ".cfg");
  // A spec compiled from TypeScript has its config with it, unless -config names another.
  const compiledConfig = args.configPath === undefined ? compiled?.config : undefined;
  if (compiledConfig === undefined && !fileSystem.existsSync(configPath)) {
    printer.print(
      MESSAGE_CODE.configFileError,
      MESSAGE_LEVEL.error,
      `TLC encountered the following error when trying to read the configuration file ${configPath}:\nFile not found.`,
    );
    return EXIT_STATUS.configParseError;
  }
  const fileName = basename(specPath, ".tla");
  const timing: Timing = {
    startTime: Date.now(),
    livenessStartTime: undefined,
    isParsed: false,
    lastProgress: undefined,
  };
  const printFinished = () => {
    const runtime = Date.now() - timing.startTime;
    printer.print(
      MESSAGE_CODE.finished,
      MESSAGE_LEVEL.none,
      `Finished in ${printer.isTool ? `${runtime}ms` : formatTlcDuration(runtime)} at (${formatTlcDate(new Date())})`,
    );
  };
  const printParsingFailed = () =>
    printer.print(
      MESSAGE_CODE.parsingFailed,
      MESSAGE_LEVEL.error,
      "Parsing or semantic analysis failed.",
    );
  // A script that fails as Node would run it exits as Node does.
  const getNodeExit = compiled?.isScript ? (await import("./typescript")).getNodeExit : undefined;
  const getScriptExit = (message: string) => {
    const nodeExit = getNodeExit?.(message);
    if (nodeExit === undefined) return undefined;
    process.stderr.write(nodeExit.stderr);
    printFinished();
    return nodeExit.code;
  };
  // A TypeScript program whose check overflows the stack is one that tla-ts can't check, which
  // isn't TLC's verdict on it.
  const printFailure = (failure: TlaError) => {
    const error =
      compiled !== undefined && failure instanceof TlaStackOverflowError
        ? new TlaStackLimitError(CHECK_STACK_MB)
        : failure;
    if (error instanceof TlaSyntaxError) {
      printParsingFailed();
    } else {
      printError(error, printer);
    }
    const exitCode = getTopLevelExitCode(error);
    if (exitCode !== EXIT_STATUS.abort) printFinished();
    return exitCode;
  };
  const config = (() => {
    try {
      if (compiledConfig !== undefined) return parseConfig(compiledConfig, version);
      const contents = fileSystem.readFileSync(configPath, "utf8");
      const given = configPath.endsWith(".tla")
        ? getEmbeddedConfig(contents, configPath.replaceAll(".tla", ""))
        : contents;
      // A compiled spec keeps the constants that its own config assigns, which its runtime reads,
      // under the config -config names.
      const kept =
        compiled === undefined
          ? []
          : compiled.config.split("\n").filter((line) => line.startsWith("CONSTANT"));
      return parseConfig([given, ...kept].join("\n"), version);
    } catch (error) {
      if (!(error instanceof TlaConfigError)) throw error;
      return error;
    }
  })();
  if (config instanceof TlaConfigError && version === "1.7.4") {
    printer.print(
      MESSAGE_CODE.general,
      MESSAGE_LEVEL.error,
      `${getUnexpectedException("tlc2.tool.ConfigFileException")}${formatNestedMessage(config.message, printer.isTool)}`,
    );
    printFinished();
    return EXIT_STATUS.error;
  }
  if (config instanceof TlaConfigError) return printFailure(config);
  // A script ends where Node's process would exit, rather than where it deadlocks.
  if (!args.isDeadlockChecked || compiled?.isScript) config.checkDeadlock = false;
  const directory = dirname(specPath);
  const isAbsoluteSpec = isAbsolute(specPath);
  // TLC searches the working directory before the directory of a relative spec path.
  const userDirectory = isAbsoluteSpec ? directory : process.cwd();
  // Deviation from TLC: TLC drops -DTLA-Library for a relative spec path with a directory part, and tla-ts searches it after that directory.
  const libraries = [
    ...(isAbsoluteSpec || directory === "." ? [] : [directory]),
    ...java.libraries,
  ];
  const directories = [userDirectory, ...libraries];
  const loadFile = createModuleLoader(directories);
  const loadModule = (name: string) => compiled?.loadModule(name) ?? loadFile(name);
  const traceSpec = getTraceSpecLocation(
    args,
    version,
    specPath.replace(/\.tla$/, ""),
    timing.startTime,
  );
  const getOperatorModules = (kind: ModuleOperator["kind"]) =>
    args.moduleOperators
      .filter((operator) => operator.kind === kind)
      .map((operator) => operator.module);
  if (printer.isTool) {
    printer.print(MESSAGE_CODE.startingSany, MESSAGE_LEVEL.none, "Starting SANY...");
  }
  const specName = isAbsoluteSpec ? fileName : specPath.replace(/\.tla$/, "");
  const jar = getToolsJar(java);
  const isSpecFound = compiled !== undefined || fileSystem.existsSync(specPath);
  const reportMissingFile =
    version === "1.7.4" ? createMissingFilePrinter174(specPath, java, jar) : undefined;
  if (reportMissingFile) {
    if (!isSpecFound && !SANY_174_STANDARD_MODULES.has(fileName)) {
      reportMissingFile(`${fileName}.tla`);
    }
  } else if (!isSpecFound && !SANY_STANDARD_MODULES.has(fileName)) {
    printMissingFile(
      userDirectory,
      isAbsoluteSpec ? `${fileName}.tla` : `./${specName}.tla`,
      libraries,
    );
  }
  const rootSource = compiled?.source;
  // A compiled spec is checked from its prepared modules, which SANY's report can't parse from
  // their texts, so its report is the line of the file it compiles.
  if (compiled !== undefined) {
    console.log(`Parsing file ${resolve(compiled.path)}`);
  }
  const sany =
    compiled !== undefined
      ? undefined
      : getSanyReport(
          specPath,
          reportMissingFile ? reportMissingModules174(loadModule, reportMissingFile) : loadModule,
          {
            fileName: specName,
            describeFile: createFileDescriber(
              specPath,
              directories,
              java,
              temporary,
              args.metadir,
              version,
            ),
            version,
            rootExtendees: [
              ...getOperatorModules("postcondition"),
              ...(traceSpec?.traceFile === undefined ? [] : ["_TLCTrace"]),
              ...args.invariants.flatMap((invariant) => invariant.modules),
              ...getOperatorModules("constraint"),
              ...getOperatorModules("view").slice(0, 1),
            ],
            suppressedCodes: args.suppressedCodes,
            errorCodes: args.errorCodes,
            onPrint: (text) => process.stdout.write(text),
            onPrintError: (text) => process.stderr.write(text),
          },
        );
  // A check whose own front end accepts the spec prints the lines of SANY's semantic checks in
  // place of running them, and one whose front end doesn't accept it runs them first.
  const checkParsedSpec = async (deferredSany: typeof sany): Promise<number> => {
    const report = deferredSany === undefined ? sany?.analyze() : undefined;
    const specification = report?.specification;
    if (report !== undefined && (report.isFailed || specification === undefined)) {
      printCheckProgress(printer, { kind: "parsed" }, timing, directory);
      printParsingFailed();
      printFinished();
      return EXIT_STATUS.specParseError;
    }
    let isSanyPrinted = deferredSany === undefined;
    try {
      const source = rootSource ?? fileSystem.readFileSync(specPath, "utf8");
      const moduleName = compiled && parseModule(compiled.source).name;
      if (moduleName !== undefined && moduleName !== fileName) {
        throw new TlaSanyFatalError(
          `File name '${fileName}' does not match the name '${moduleName}' of the top level module it contains.`,
          undefined,
        );
      }
      const standardModules = getSanyStandardModules(version);
      const runtimeInvariants =
        specification === undefined
          ? args.invariants.map((invariant) => ({
              name: invariant.expression,
              module: undefined,
              source: undefined,
            }))
          : getRuntimeInvariants(
              source,
              specification.root,
              args.invariants,
              (name) =>
                loadModule(name) ?? standardModules.get(name) ?? extractModule(source, name),
              version,
            );
      const options: CheckOptions & CliSettings = {
        workers: args.workers,
        programPath: compiled?.base === undefined ? compiled?.path : undefined,
        livenessCheck:
          livenessCheck === "off"
            ? "off"
            : ["final", "seqfinal"].includes(livenessCheck)
              ? "final"
              : "default",
        seed: args.seed,
        fingerprintPolynomial: args.fingerprintIndex,
        maxSetSize: args.maxSetSize,
        preparedModules: compiled?.preparedModules,
        base: compiled?.base,
        rankedStrings: compiled?.strings,
        isLazyValueExpanded: args.isLazyValueExpanded,
        isViewPrinted: args.isViewPrinted,
        dump,
        isTool: printer.isTool,
        isContinued: args.isContinued,
        moduleOperators: args.moduleOperators,
        traceSpec,
        coverage: args.coverage,
        isSanyReported: true,
        isSanyAccepted: report !== undefined,
        parsedSources: deferredSany?.shareModules(),
        onFrontEnd:
          deferredSany &&
          ((hasWarnings) => {
            if (hasWarnings) throw new TlaSyntaxError("SANY's checks report the spec's warnings.");
            if (isSanyPrinted) return;
            isSanyPrinted = true;
            deferredSany.accept();
          }),
        isWarningEnabled: args.isWarningEnabled,
        errorCodes: args.errorCodes,
        version,
        onProgress: (progress) => printCheckProgress(printer, progress, timing, directory),
        onPrint: printer.printOutput,
        // A compiled spec is checked from its text, whose strings the check ranks with those of its
        // prepared modules.
        source,
        config,
        onPause: () => fileSystem.readSync(0, Buffer.alloc(1)),
        readLine: readStandardInputLine,
        printPrompt: (text, code) =>
          code === undefined ? console.log(text) : printer.print(code, MESSAGE_LEVEL.none, text),
        hasUserFile: args.userFile !== undefined,
        systemProperties: java.systemProperties,
        runtimeInvariants: runtimeInvariants.map((invariant) => ({
          name: invariant.name,
          module: invariant.module,
        })),
        loadModule: (name) =>
          runtimeInvariants.find((invariant) => invariant.module === name)?.source ??
          loadModule(name),
        overriddenModules: java.overriddenModules,
        loadClass: (name) => {
          const classPath = getClassPath(directory, name);
          return fileSystem.existsSync(classPath) ? fileSystem.readFileSync(classPath) : undefined;
        },
        readFile: readJavaFile,
        writeFile: writeJavaFile,
        makeDirectory: makeJavaDirectory,
      };
      const writeTraceExplorationSpec = (text: string | undefined) => {
        if (!traceSpec || text === undefined) return;
        const path = resolveJavaPath(traceSpec.directory, `${traceSpec.module}.tla`);
        makeJavaDirectory(traceSpec.directory);
        const failure = (() => {
          try {
            writeJavaFile(path, text);
            return undefined;
          } catch (error) {
            if (!(error instanceof TlaEvaluationError)) throw error;
            return error;
          }
        })();
        printer.print(
          failure ? MESSAGE_CODE.traceSpecFailed : MESSAGE_CODE.traceSpecWritten,
          MESSAGE_LEVEL.none,
          failure
            ? `Failed to generate trace exploration spec; error message: ${failure.message}`
            : `Trace exploration spec path: ${path}`,
        );
      };
      // Deviation from TLC: its recorder appends every trace it prints to one trace spec, as under -continue or after a simulation error, which is no behavior of the spec, so tla-ts writes the last trace's.
      let recordedTraceSpec: string | undefined;
      if (args.mode !== "model-check") {
        const status = (await import("../simulate")).simulate({
          ...options,
          traceDepth: args.traceDepth,
          traceCount: args.traceCount,
          aril: args.aril,
          isGenerating: args.mode === "generate",
          scheduler: args.scheduler,
          isDiffTrace: args.isDiffTrace,
          actionStatistics: args.actionStatistics,
          behaviorFile: args.behaviorFile,
          onSimulation: (output) => {
            if (output.kind === "trace-spec") recordedTraceSpec = output.text;
            else printSimulation(printer, output, timing.startTime);
          },
        });
        printFinished();
        writeTraceExplorationSpec(recordedTraceSpec);
        return status;
      }
      if (args.dfidDepth !== undefined) {
        const status = (await import("../dfid")).checkDepthFirst({
          ...options,
          maxDepth: args.dfidDepth,
          isDiffTrace: args.isDiffTrace,
          onOutput: (output) => {
            if (output.kind === "trace-spec") recordedTraceSpec = output.text;
            else printDepthFirst(printer, output, timing.startTime);
          },
        });
        printFinished();
        writeTraceExplorationSpec(recordedTraceSpec);
        return status;
      }
      const result = await check(options);
      if (compiled !== undefined && result.failure?.message === STACK_OVERFLOW_MESSAGE) {
        throw new TlaStackLimitError(CHECK_STACK_MB, result.depth);
      }
      const nodeExit = result.failure && getScriptExit(result.failure.message);
      if (nodeExit !== undefined) return nodeExit;
      printResult(result, printer, timing);
      printFinished();
      writeTraceExplorationSpec(result.traceSpec);
      return result.failure?.exitCode ?? EXIT_CODES[result.status];
    } catch (caught) {
      if (!isSanyPrinted) return checkParsedSpec(undefined);
      const error = isStackOverflow(caught)
        ? createStackOverflowError()
        : caught instanceof TlaOutOfMemoryError
          ? setExitCode(new TlaEvaluationError(OUT_OF_MEMORY_MESSAGE), EXIT_STATUS.error)
          : caught;
      if (!(error instanceof TlaError)) throw error;
      const nodeExit = getScriptExit(error.message);
      if (nodeExit !== undefined) return nodeExit;
      if (error instanceof TlaSyntaxError) console.log(formatSanyErrors(error, fileName));
      if (!timing.isParsed) printCheckProgress(printer, { kind: "parsed" }, timing, directory);
      return printFailure(error);
    }
  };
  return checkParsedSpec(
    sany?.isAcceptable === true && args.invariants.length === 0 ? sany : undefined,
  );
};

const readStandardInputLine = () => {
  const bytes: number[] = [];
  const byte = Buffer.alloc(1);
  let isRead = false;
  while (fileSystem.readSync(0, byte) === 1) {
    isRead = true;
    if (byte[0] === 0x0a) break;
    bytes.push(byte[0]);
  }
  return isRead ? Buffer.from(bytes).toString().replace(/\r$/, "") : undefined;
};

const formatSanyErrors = (error: TlaSyntaxError, specName: string) => {
  const isFatal = error instanceof TlaSanyFatalError;
  if (!isFatal && !error.failure)
    return `Semantic errors:\n\n*** Errors: 1\n\n${error.message}\n\n`;
  const report = !isFatal
    ? `In module ${specName}\n\nCould not parse module ${specName} from file ${specName}.tla`
    : error.location === undefined
      ? `Unknown location\n\n${error.message}`
      : `In module ${error.location}\n\n${error.message}`;
  const parseError = error.failure ? `***Parse Error***\n${error.message}\n\n` : "";
  return `${parseError}\nFatal errors while parsing TLA+ spec in file ${specName}\n\n${report}\n*** Errors: 1\n\n${report}\n\n\n`;
};

export const checkSpecs = async (args: string[], java: JavaProperties) => {
  const version = java.tlcVersion ?? "master";
  const parsed = parseTlcArguments(args);
  if (parsed === "usage") {
    console.log(getTlcUsage());
    return 1;
  }
  if ("error" in parsed) {
    if (parsed.kind === "uncaught") {
      console.error(`Exception in thread "main" ${parsed.error}`);
      return 1;
    }
    return printCommandLineError(parsed.isTool, version, parsed.error);
  }
  const dump = parsed.dump && getStateDump(parsed.dump, parsed.isDiffTrace);
  if (dump?.path.startsWith("${metadir}")) {
    dump.path = dump.path.replaceAll("${metadir}", createMetadir(parsed));
  }
  const dumpPath = dump?.path;
  if (dumpPath !== undefined) {
    try {
      fileSystem.writeFileSync(dumpPath, dump?.dot ? getDotHeader(dump, version) : "");
    } catch {
      console.log(`Error: Unable to write to file ${dumpPath}`);
      return printCommandLineError(
        parsed.isTool,
        version,
        `Error: Given file name ${dumpPath} for dumping states invalid.`,
      );
    }
  }
  const isConfigured = parsed.configPath !== undefined;
  if (isConfigured && parsed.specs.length > 1) {
    return printCommandLineError(
      parsed.isTool,
      version,
      `Error: more than one input files: ${parsed.specs[0].replace(/\.tla$/, "")} and ${parsed.specs[1]}`,
    );
  }
  const inputs = getInputPaths(parsed.specs);
  const specPaths = inputs
    .map((input) => ({
      ...input,
      path:
        input.isGlobbed || /\.(tla|cfg)$/.test(input.path) || isProgramPath(input.path)
          ? input.path.replace(/\.cfg$/, ".tla")
          : `${input.path}.tla`,
    }))
    .filter(
      (input) =>
        isProgramPath(input.path) ||
        (input.path.endsWith(".tla") &&
          (!input.isGlobbed ||
            isConfigured ||
            fileSystem.existsSync(input.path.replace(/\.tla$/, ".cfg")))),
    )
    .map((input) => input.path);
  if (specPaths.length === 0) {
    return printCommandLineError(parsed.isTool, version, "Error: Missing input TLA+ module.");
  }
  if (isConfigured && specPaths.length > 1) {
    console.error("Error: -config applies to one specification, but several were given.");
    return 1;
  }
  const findSpec = (path: string) =>
    fileSystem.existsSync(path) || isAbsolute(path)
      ? path
      : (java.libraries
          .map((directory) => resolveModulePath(directory, path))
          .find(fileSystem.existsSync) ?? path);
  const paths = [...new Set(specPaths.map(findSpec))];
  // Most of a TypeScript check's code runs a few times, which V8 runs without feedback.
  if (paths.some(isProgramPath)) setFlagsFromString("--no-lazy-feedback-allocation");
  const exitCodes: number[] = [];
  const userFile = parsed.userFile;
  // Several TypeScript or JavaScript files share a program of each project of theirs.
  const shareFiles = async <T>(programPaths: readonly string[], run: () => Promise<T>) =>
    programPaths.length > 1
      ? (await import("../typescript/program")).shareParsedFiles(programPaths, run)
      : run();
  // With -shared, the TypeScript files check in groups, each of which shares one program, which
  // runs once, and each file's model starts from the state it leaves.
  const isShared =
    parsed.isShared &&
    paths.filter(isProgramPath).length > 1 &&
    (parsed.workers ?? 1) === 1 &&
    parsed.moduleOperators.length + parsed.invariants.length === 0;
  const group = isShared ? getSharedGroup() : undefined;
  // The run compiles the shared program of each group of its TypeScript files, so that it parses
  // each file once for every group, and checks the group in a worker of its own.
  if (isShared && group === undefined) {
    return shareFiles(paths.filter(isProgramPath), () =>
      checkSharedGroups(process.argv.slice(2), paths.length, (first, count) => {
        const programPaths = paths.slice(first, first + count).filter(isProgramPath);
        return programPaths.length > 1
          ? import("./typescript").then((typescript) =>
              typescript.compileSharedProgram(
                programPaths,
                parsed.maxSetSize,
                SHARED_PROGRAM_BUDGET,
              ),
            )
          : Promise.resolve(undefined);
      }),
    );
  }
  const groupPaths =
    group === undefined ? paths : paths.slice(group.first, group.first + group.count);
  const programPaths = groupPaths.filter(isProgramPath);
  const checkGroup = async () => {
    const program = group?.program;
    const inputs =
      program === undefined
        ? []
        : await (
            await import("./typescript")
          ).compileSharedFiles(program, {
            maxSetSize: parsed.maxSetSize,
            seed: parsed.seed,
            fingerprintPolynomial: parsed.fingerprintIndex,
            version,
          });
    return shareFiles(programPaths, async () => {
      for (const [offset, path] of groupPaths.entries()) {
        const index = offset + (group?.first ?? 0);
        if (index > 0) console.log("");
        const printer = createMessagePrinter({
          isTool: parsed.isTool,
          isWarningEnabled: parsed.isWarningEnabled,
          isDiffTrace: parsed.isDiffTrace,
          version,
          suppressedCodes: parsed.suppressedCodes,
          errorCodes: parsed.errorCodes,
          onOutput:
            userFile === undefined
              ? undefined
              : (text) => fileSystem.appendFileSync(userFile, `${text}\n`),
        });
        exitCodes.push(
          await reportErrors(async () => {
            const isTypeScript = isProgramPath(path);
            // An extension: TLC refuses more than one spec, and tla-ts checks each one under its name,
            // before a TypeScript file compiles, so a stop names the file it comes from.
            if (paths.length > 1) {
              console.log(
                isTypeScript
                  ? `Checking ${basename(path)}`
                  : `Checking ${basename(path)} with ${basename(path, ".tla")}.cfg`,
              );
            }
            // A stack overflow that nothing caught ends the check as one that the check caught does.
            try {
              const compiled = isTypeScript
                ? (inputs[programPaths.indexOf(path)] ??
                  (await (
                    await import("./typescript")
                  ).compileTypeScriptFile(path, parsed.maxSetSize)))
                : undefined;
              compiled?.notes.forEach((note) => console.log(note));
              if (parsed.isFramePrinted && compiled?.frame !== undefined)
                console.log(compiled.frame);
              return await checkSpec(
                compiled?.specPath ?? path,
                drawSeeds(
                  parsed,
                  compiled === undefined
                    ? 1
                    : (await import("./typescript")).getProgramWorkers(compiled),
                ),
                dump,
                java,
                printer,
                compiled,
              );
            } catch (error) {
              if (!isStackOverflow(error)) throw error;
              throw isTypeScript
                ? new TlaStackLimitError(CHECK_STACK_MB)
                : createStackOverflowError();
            }
          }, printer),
        );
      }
      return exitCodes;
    });
  };
  const checked =
    group !== undefined && group.count > 1 ? await checkHeldBack(checkGroup) : await checkGroup();
  return checked.find((exitCode) => exitCode !== EXIT_STATUS.success) ?? EXIT_STATUS.success;
};

const createMissingFilePrinter174 = (
  specPath: string,
  java: JavaProperties,
  jar: string | undefined,
) => {
  const specDirectory = specPath.slice(0, specPath.lastIndexOf("/") + 1);
  const isRelativeToDirectory = !isAbsolute(specPath) && specDirectory !== "";
  const libraries = (isRelativeToDirectory ? [specDirectory] : java.libraries).map(toLibraryPath);
  const lastDirectory =
    libraries.length > 0
      ? libraries[libraries.length - 1]
      : isAbsolute(specPath)
        ? specDirectory
        : "";
  return (fileName: string) => printMissingFile174(`${lastDirectory}${fileName}`, libraries, jar);
};
