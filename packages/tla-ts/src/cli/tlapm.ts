import { fileSystem } from "../file-system";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { availableParallelism } from "node:os";
import { TlaProofError, TlaProverError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import type { LineRange } from "../obligations/generate";
import {
  getAtPrefix,
  getErrorSetting,
  getLocusText,
  type ObligationWarning,
} from "../obligations/expression";
import {
  formatLocus,
  formatSummary,
  getObligations,
  WHOLE_MODULE,
  type ModuleObligations,
  type PrintedObligation,
} from "../obligations";
import { format, renderDoc } from "../obligations/format";
import { printSequent, type PrinterOptions } from "../obligations/printer";
import { findSolvers, findTlapsDirectories } from "../prover/find-solvers";
import { quoteShellArgument } from "../prover/run-process";
import { parseDefaultMethods, parseOcamlFloat, parseOcamlInt } from "../prover/prep/methods";
import {
  encodeProofTheory,
  formatNormalized,
  proveObligations,
  TLAPM_VERSION,
  type BackendSettings,
} from "../prover/prove";
import { getFailureReason, isProvedAttempt, type ProofAttempt } from "../prover/results";
import { TLAPM_LIBRARY } from "../prover/tlapm-library";
import {
  getKnownResults,
  loadFingerprints,
  saveHistory,
  type FingerprintTable,
} from "../prover/tlapm/cache";
import { formatTlcDate } from "../tlc/messages";
import { TLAPM_COMMAND, USAGE, type ParsedArgs } from "./options";
import { streamWorkerOutput } from "./held-output";
import { getInputPaths, isProgramPath, reportErrors } from "./shared";
import { formatTlapmConfig } from "./tlapm-config";

interface TlapmArgument {
  name: string;
  values: ("int" | "float" | "string")[];
  doc: string;
}

const BLANK_ARGUMENT: TlapmArgument = { name: "", values: [], doc: " " };

const TLAPM_ARGUMENTS: TlapmArgument[] = [
  BLANK_ARGUMENT,
  { name: "(basic options)", values: [], doc: " " },
  BLANK_ARGUMENT,
  { name: "--help", values: [], doc: " show this help message and exit" },
  { name: "-help", values: [], doc: " (same as --help)" },
  { name: "--version", values: [], doc: " show version number and exit" },
  { name: "--verbose", values: [], doc: " produce verbose messages" },
  { name: "-v", values: [], doc: " (same as --verbose)" },
  BLANK_ARGUMENT,
  { name: "--where", values: [], doc: " show location of standard library and exit" },
  { name: "--config", values: [], doc: " show configuration and exit" },
  { name: "--summary", values: [], doc: " show summary of theorems (implies -N and not -C)" },
  {
    name: "--strict",
    values: [],
    doc: " report incomplete proofs, empty proof targets and failed obligations as errors and exit with a non-zero status",
  },
  { name: "--timing", values: [], doc: " show runtime statistics" },
  BLANK_ARGUMENT,
  { name: "-I", values: ["string"], doc: "<dir> add <dir> to search path" },
  { name: "-d", values: ["string"], doc: "" },
  BLANK_ARGUMENT,
  { name: "-k", values: [], doc: " keep going on backend failures" },
  { name: "-N", values: [], doc: " do not run any backend verifiers" },
  { name: "-C", values: [], doc: " check proofs in Isabelle/TLA+" },
  BLANK_ARGUMENT,
  { name: "--threads", values: ["int"], doc: "<int> set number of worker threads to <int>" },
  {
    name: "--method",
    values: ["string"],
    doc: "<meth> set default method to <meth> (try --method help)",
  },
  { name: "--solver", values: ["string"], doc: "<solver> set SMT solver to <solver>" },
  { name: "--smt-logic", values: ["string"], doc: "<logic> set SMT logic to <logic>" },
  { name: "--stretch", values: ["float"], doc: "<f> multiply all timeouts by <f>" },
  { name: "--fast-isabelle", values: [], doc: "" },
  BLANK_ARGUMENT,
  { name: "(advanced options)", values: [], doc: " " },
  BLANK_ARGUMENT,
  { name: "--noflatten", values: [], doc: " do not flatten obligations" },
  { name: "--nonormal", values: [], doc: " do not normalize obligations before printing" },
  { name: "--debug", values: ["string"], doc: "{[-]<flag>} enable/disable debugging flags" },
  { name: "--paranoid", values: [], doc: "" },
  { name: "--isaprove", values: [], doc: "" },
  BLANK_ARGUMENT,
  { name: "--toolbox", values: ["int", "int"], doc: "<int><int> toolbox mode" },
  {
    name: "--toolbox-vsn",
    values: ["int"],
    doc: "<int> Toolbox protocol version, 1|2, 1 by default.",
  },
  { name: "--line", values: ["int"], doc: "<int> line to prove" },
  {
    name: "--wait",
    values: ["int"],
    doc: "<time> wait for <time> before printing obligations in progress",
  },
  {
    name: "--stdin",
    values: [],
    doc: " read the tla file from stdin instead of file system. Only applies if single tla file is provided as input.",
  },
  {
    name: "--prefer-stdlib",
    values: [],
    doc: " prefer built-in standard modules if the module search path contains files with the same names as modules in stdlib.",
  },
  {
    name: "--parser",
    values: ["string"],
    doc: " Set parser backend to use: TLAPM (default) or SANY.",
  },
  {
    name: "--module-jar",
    values: ["string"],
    doc: " Add a path to a .jar file containing additional TLA+ modules, such\n        as the community modules. Multiple .jar files can be added by using\n        this option multiple times.",
  },
  { name: "--noproving", values: [], doc: " do not prove, report fingerprinted results only" },
  BLANK_ARGUMENT,
  { name: "--printallobs", values: [], doc: " print obligations in all toolbox messages" },
  BLANK_ARGUMENT,
  { name: "--fpdir", values: ["string"], doc: "" },
  { name: "--safefp", values: [], doc: " check tlapm, zenon, Isabelle versions for fingerprints" },
  {
    name: "--nofp",
    values: [],
    doc: " do not use existing fingerprints, but overwrite any preexisting fingerprints associated with the current proof obligations, using the newly computed fingerprints and results",
  },
  {
    name: "--nofpl",
    values: ["int", "int"],
    doc: "<int><int> disable fingerprint use between given lines",
  },
  { name: "--cleanfp", values: [], doc: " erase fingerprint file before starting" },
  BLANK_ARGUMENT,
  {
    name: "--erasefp",
    values: ["string", "string"],
    doc: "<f><back> erase from file <f> all results of backend <back>",
  },
  {
    name: "--printfp",
    values: ["string"],
    doc: "<f> print the fingerprints stored in file <f> and quit",
  },
  {
    name: "--usefp",
    values: ["string"],
    doc: "<f> load fingerprints from file <f> (save as usual)",
  },
  { name: "--fpp", values: [], doc: " print the fingerprints of obligations in toolbox messages" },
  {
    name: "--cache-dir",
    values: ["string"],
    doc: '<directory> save auxiliary and temporary files under <directory>. Alternatively, this directory can be defined via the variable `TLAPM_CACHE_DIR` of the runtime environment. The command-line parameter takes precedence over the environment variable. If neither is specified, the default value is ".tlacache".',
  },
];

const getMetavariableLength = (doc: string) => /^[^ ]* */.exec(doc)?.[0].length ?? 0;

const getArgumentUsage = () => {
  const width = Math.max(
    ...TLAPM_ARGUMENTS.map(
      (argument) => argument.name.length + getMetavariableLength(argument.doc),
    ),
  );
  return `Usage: tla tlapm <options> FILE ...\noptions are:\n${TLAPM_ARGUMENTS.filter(
    (argument) => argument.doc !== "",
  )
    .map((argument) => {
      const cut = getMetavariableLength(argument.doc);
      return `  ${argument.name} ${argument.doc.slice(0, cut)}${" ".repeat(width - argument.name.length - cut)}${argument.doc.slice(cut)}\n`;
    })
    .join("")}`;
};

// Deviation from tlapm: it lists CVC4, which has no more releases.
const METHOD_HELP = `configured methods:

  zenon   -- Zenon
  auto    -- Isabelle with "auto" tactic
  blast   -- Isabelle with "blast" tactic
  force   -- Isabelle with "force" tactic
  smt     -- Default SMT solver
  z3      -- Z3
  cvc5    -- cvc5
  yices   -- Yices
  verit   -- VeriT
  spass   -- SPASS
  zipper  -- Zipperposition
  ls4     -- LS4

  fail    -- Dummy method that always fails`;

const getArgumentError = (args: string[]) => {
  for (let index = 0; index < args.length; index++) {
    const name = args[index];
    if (name === "--version") return undefined;
    if (!name.startsWith("-")) continue;
    const argument = TLAPM_ARGUMENTS.find((innerArgument) => innerArgument.name === name);
    if (!argument) return `unknown option '${name}'`;
    for (const kind of argument.values) {
      index++;
      if (index === args.length) return `option '${name}' needs an argument`;
      const value = args[index];
      if (kind === "int" && parseOcamlInt(value) === undefined)
        return `wrong argument '${value}'; option '${name}' expects an integer`;
      if (kind === "float" && parseOcamlFloat(value) === undefined)
        return `wrong argument '${value}'; option '${name}' expects a float`;
    }
    const value = args[index];
    if (name === "--threads" && (parseOcamlInt(value) ?? 0) < 0)
      return "--threads requires a positive argument";
    if (name === "--debug" && value.split(",").includes("oldsmt"))
      return "--debug oldsmt: the old SMT encoding has been removed";
    if (name === "--method") {
      if (value === "help") return undefined;
      try {
        parseDefaultMethods(value);
      } catch (error) {
        if (!(error instanceof TlaProverError)) throw error;
        return error.message;
      }
    }
  }
  return undefined;
};

const isImplicit = (path: string) =>
  !isAbsolute(path) && !path.startsWith("./") && !path.startsWith("../");

const getDirectoryPrefix = (directory: string) =>
  directory === "" || directory.endsWith("/") ? directory : `${directory}/`;

const readSource = (path: string, file = path) =>
  fileSystem.existsSync(path)
    ? { file, path, source: fileSystem.readFileSync(path, "utf8") }
    : undefined;

interface ModuleSource {
  file: string;
  path: string | undefined;
  source: string;
}

interface CompiledProgram {
  module: ModuleSource;
  /** The modules that the program's own module extends, by name. */
  modules: ReadonlyMap<string, ModuleSource>;
  isCompiled: boolean;
  notes: readonly string[];
}

const printNotes = (program: CompiledProgram) => {
  for (const note of program.notes) console.log(note);
};

const compilePrograms = async (files: readonly string[], isProving: boolean, workers: number) => {
  const programs = new Map<string, CompiledProgram>();
  const paths = files.filter((file) => isProgramPath(file) && fileSystem.existsSync(file));
  if (paths.length === 0) return programs;
  const { getProgramProof, requireMetAssumptions } = await import("../typescript/program-proof");
  const compileProgram = async (path: string): Promise<CompiledProgram> => {
    const proof = await getProgramProof({
      source: fileSystem.readFileSync(path, "utf8"),
      fileName: path,
    });
    if (isProving) await requireMetAssumptions(proof, workers);
    const modules = new Map<string, ModuleSource>();
    for (const [name, source] of proof.modules)
      modules.set(name, { file: `${name}.tla`, path: undefined, source });
    return {
      module: { file: `${proof.name}.tla`, path, source: proof.source },
      modules,
      isCompiled: proof.isCompiled,
      notes: [
        ...(proof.assumptions ?? []).map((text) => `assumed: ${text}`),
        ...(proof.checks ?? []).map((text) => `checked: ${text}`),
        ...(proof.undescribed ?? []).map((text) => `must not happen: ${text}`),
        ...(proof.unproved ?? []).map(
          (name) => `not proved: ${name}, a property of behaviors, which tla checks`,
        ),
      ],
    };
  };
  for (const path of paths) {
    const program = await compileProgram(path).catch((error: unknown) => {
      for (const compiled of programs.values()) printNotes(compiled);
      throw error;
    });
    programs.set(path, program);
  }
  return programs;
};

const createModuleReader = (
  files: readonly string[],
  parsed: ParsedArgs,
  compiled: ReadonlyMap<string, CompiledProgram>,
) => {
  const programs = new Map<string, ModuleSource>();
  for (const file of files) {
    const program = compiled.get(file);
    if (program === undefined) continue;
    programs.set(file, program.module);
    for (const [name, module] of program.modules) programs.set(name, module);
  }
  const prefixes = [
    ".",
    ...parsed.options.flatMap((option) => (option.name === "-I" ? option.values : [])),
    ...findTlapsDirectories(process.env)
      .map((directory) => join(directory, "stdlib"))
      .filter(fileSystem.existsSync)
      .slice(0, 1),
  ].map(getDirectoryPrefix);
  const parents = [...new Set(files.map((file) => dirname(file)))]
    .reverse()
    .map(getDirectoryPrefix);
  return (input: string): ModuleSource | undefined => {
    const program = programs.get(input);
    if (program !== undefined) return program;
    const path = input.endsWith(".tla") ? input : `${input}.tla`;
    // Deviation from tlapm: A missing ./Test.tla must not silently prove a different file on the search path.
    if (!isImplicit(path)) return readSource(path);
    for (const prefix of prefixes) {
      const file = prefix + path;
      const found = readSource(isImplicit(file) ? `./${file}` : file);
      if (found) return found;
    }
    const library = TLAPM_LIBRARY.get(path.slice(0, -4));
    if (library !== undefined) return { file: path, path: undefined, source: library };
    for (const prefix of parents) {
      const found = readSource(prefix + path, path);
      if (found) return found;
    }
    return undefined;
  };
};

type ReadModule = (input: string) => ModuleSource | undefined;

interface ProofRun {
  files: readonly string[];
  readModule: ReadModule;
  isCompiled: boolean;
  /** Whether other runs can prove modules with the same names. */
  isSeparate: boolean;
}

const listModules = (directory: string) =>
  fileSystem.readdirSync(directory).filter((name) => name.endsWith(".tla"));

const getLocation = (path: string) =>
  join(fileSystem.realpathSync.native(dirname(path)), basename(path));

// Deviation from tlapm: An input can't replace another input, or a module that another input imports, which would leave a file unproved.
const isReplacing = (inputs: readonly ModuleSource[], readModule: ReadModule) => {
  const paths = new Map<string, string>();
  const isTaken = (name: string, path: string) => {
    const key = name.toLowerCase();
    const isOther = (paths.get(key) ?? path) !== path;
    paths.set(key, path);
    return isOther;
  };
  const found = inputs.flatMap((input) => (input.path === undefined ? [] : [input.path]));
  const directories = new Set(found.map((path) => fileSystem.realpathSync.native(dirname(path))));
  return (
    inputs.some((input) => {
      if (input.path === undefined) return false;
      const name = basename(input.file, ".tla");
      const path = getLocation(input.path);
      const imported = readModule(name);
      return (
        isTaken(name, path) ||
        (imported !== undefined &&
          (imported.path === undefined || isTaken(name, getLocation(imported.path))))
      );
    }) ||
    (directories.size > 1 &&
      [...directories].some((directory) =>
        listModules(directory).some((file) =>
          isTaken(basename(file, ".tla"), join(directory, file)),
        ),
      ))
  );
};

const planRuns = (
  files: readonly string[],
  parsed: ParsedArgs,
  compiled: ReadonlyMap<string, CompiledProgram>,
): ProofRun[] => {
  const readModule = createModuleReader(files, parsed, compiled);
  const isCompiled = files.some((file) => compiled.get(file)?.isCompiled);
  const together = { files, readModule, isCompiled, isSeparate: false };
  if (files.length === 1) return [together];
  const inputs = files.flatMap((file) => readModule(file) ?? []);
  if (inputs.length < files.length || !isReplacing(inputs, readModule)) return [together];
  const distinct = new Map(
    files.map((file, index) => [getLocation(inputs[index].path ?? file), file]),
  );
  return [...distinct.values()].toReversed().map((file) => {
    const others = files.filter((other) => other !== file && !compiled.has(other));
    return {
      files: [file],
      readModule: createModuleReader([...others, file], parsed, compiled),
      isCompiled: compiled.get(file)?.isCompiled === true,
      isSeparate: true,
    };
  });
};

const printToolboxMessage = (fields: string[]) =>
  console.error(`@!!BEGIN\n${fields.map((field) => `@!!${field}\n`).join("")}@!!END\n`);

const printObligationMessage = (obligation: PrintedObligation, status: string, fields: string[]) =>
  printToolboxMessage([
    "type:obligation",
    `id:${obligation.id}`,
    `loc:${formatLocus(obligation.locus)}`,
    `status:${status}`,
    ...fields,
  ]);

const STRICT_EXIT_STATUS = { failed: 10, incomplete: 11, emptyTarget: 12 };

const checkStrictly = (module: ModuleObligations, isTargeted: boolean, isSummary: boolean) => {
  const summary = module.summary;
  if (!isSummary) {
    for (const locus of summary.absent) console.error(`Missing proof at ${getLocusText(locus)}`);
    for (const locus of summary.omitted) console.error(`Omitted proof at ${getLocusText(locus)}`);
  }
  const isIncomplete = summary.absent.length + summary.omitted.length > 0;
  if (isIncomplete) {
    console.error(
      `${getAtPrefix(module.location)}[ERROR]: Proof incomplete in module ${JSON.stringify(module.name)}: ${summary.absent.length} missing, ${summary.omitted.length} omitted proof step(s).`,
    );
  }
  const isEmpty = isTargeted && module.obligations.length === 0;
  if (isEmpty) {
    console.error(
      `${getAtPrefix(module.location)}[ERROR]: No proof obligation found for the selected target.`,
    );
  }
  return [
    ...(isIncomplete ? [STRICT_EXIT_STATUS.incomplete] : []),
    ...(isEmpty ? [STRICT_EXIT_STATUS.emptyTarget] : []),
  ];
};

const TLAPM_FAILURE_STATUS = 3;

const TLAPM_USAGE_STATUS = 2;

const UNPROVED_ENDING = [
  ' tlapm ending abnormally with Failure("backend errors: there are unproved obligations")',
  'Raised at Stdlib.failwith in file "stdlib.ml", line 29, characters 17-33',
  'Called from Tlapm_lib.process_module in file "src/tlapm_lib.ml", lines 492-493, characters 12-37',
  'Called from Tlapm_lib.main.f in file "src/tlapm_lib.ml", line 640, characters 23-43',
  'Called from Stdlib__List.fold_left in file "list.ml", line 125, characters 24-34',
  'Called from Tlapm_lib.main in file "src/tlapm_lib.ml", line 643, characters 13-40',
  'Called from Tlapm_lib.init in file "src/tlapm_lib.ml", line 659, characters 8-59',
  "",
].join("\n");

interface ErrorSetting {
  location?: string;
  message: string;
}

const reportAbnormalEnding = (
  error: TlaProofError,
  errorSetting: ErrorSetting,
  isToolbox: boolean,
) => {
  console.error(` tlapm ending abnormally with ${error.exception}\n`);
  if (isToolbox)
    printToolboxMessage(
      errorSetting.message === ""
        ? [
            "type:error",
            "url:http://tla.msr-inria.inria.fr/bugs",
            `msg:Oops, this seems to be a bug in TLAPM.\nPlease give feedback to developers.\n\n\n ${error.exception}\n`,
          ]
        : [
            "type:warning",
            `msg:${errorSetting.location === undefined ? "" : `${errorSetting.location}\n\n`}${errorSetting.message}`,
          ],
    );
};

type Outcome<Value> = { kind: "done"; value: Value } | { kind: "aborted"; error: TlaProofError };

const getAbortedOutcome = (error: unknown): Outcome<never> => {
  if (!(error instanceof TlaProofError)) throw error;
  return { kind: "aborted", error };
};

interface GeneratedModule {
  module: ModuleObligations;
  path: string | undefined;
  /** What tells the module from another one with the same name, where there can be one. */
  shownPath: string | undefined;
  /** The files to keep with the results, which the modules of a run share. */
  sourceFiles: Set<string>;
}

const generateObligations = (generate: () => GeneratedModule[]): Outcome<GeneratedModule[]> => {
  try {
    return { kind: "done", value: generate() };
  } catch (error) {
    return getAbortedOutcome(error);
  }
};

const printAttempt = (
  obligation: PrintedObligation,
  attempt: ProofAttempt,
  printing: PrinterOptions,
) => {
  const timeLimitMs = attempt.method.timeLimitMs;
  const used =
    attempt.kind !== "decided"
      ? ""
      : `; time-used: ${(attempt.timeUsedMs / 1000).toFixed(1)} (${Math.round((100 * attempt.timeUsedMs) / timeLimitMs)}%)`;
  const times =
    timeLimitMs === 0
      ? ""
      : `time-limit: ${timeLimitMs === Infinity ? "inf" : Number((timeLimitMs / 1000).toPrecision(6))}${used}`;
  const method = [attempt.method.tactic, times].filter(Boolean).join("; ");
  const reason = getFailureReason(attempt);
  const isProved = isProvedAttempt(attempt);
  const isReused = attempt.kind === "reused";
  const note =
    attempt.kind === "decided"
      ? attempt.note
      : attempt.kind === "refused"
        ? `${attempt.reason}\nObligation:\n\n`
        : attempt.kind === "unavailable"
          ? `\n\\* ${attempt.warning}\n`
          : undefined;
  const shipped = attempt.kind === "unavailable" || isReused ? attempt.shipped : undefined;
  printObligationMessage(obligation, isProved ? "proved" : "failed", [
    `prover:${attempt.method.prover}`,
    ...(method === "" ? [] : [`meth:${method}`]),
    ...(reason === undefined ? [] : [`reason:${reason}`]),
    `already:${isReused}`,
    ...(isProved
      ? []
      : [
          `obl:${isReused ? "" : (note ?? "\n")}${shipped ?? formatNormalized(obligation, attempt, { ...printing, isTemporal: attempt.method.prover === "ls4" })}`,
        ]),
  ]);
};

const printWarning = (warning: ObligationWarning, isToolbox: boolean) => {
  if (warning.channel === "stdout") return console.log(warning.text);
  const isToolboxMessage = warning.channel === "toolbox" || warning.channel === "toolboxOnly";
  if (isToolbox && isToolboxMessage)
    return printToolboxMessage(["type:warning", `msg:${warning.text}`]);
  if (warning.channel !== "toolboxOnly") console.error(warning.text);
};

const printFailedObligation = (obligation: PrintedObligation, reason: string) =>
  printObligationMessage(obligation, "failed", [
    "prover:fail",
    "meth:time-limit: inf",
    `reason:${reason}`,
    "already:false",
    `obl:${obligation.text}`,
  ]);

interface ProvingSettings {
  isToolbox: boolean;
  isProving: boolean;
  workers: number;
  isFingerprinted: (obligation: PrintedObligation) => boolean;
  fingerprints: FingerprintTable;
  backends: BackendSettings;
  printing: PrinterOptions;
  isKeepingFiles: boolean;
  smtCommand: string | undefined;
}

const proveModule = async (
  module: ModuleObligations,
  directory: string,
  fingerprintsPath: string,
  settings: ProvingSettings,
) => {
  const knownResults = getKnownResults(settings.fingerprints);
  const missing = new Set<string>();
  const save = settings.isKeepingFiles
    ? (file: string, text: string) => fileSystem.writeFileSync(`${directory}/${file}`, text)
    : undefined;
  const reports = await proveObligations(module.obligations, {
    ...settings.backends,
    workers: settings.workers,
    results: knownResults.results,
    isFingerprinted: settings.isFingerprinted,
    isProving: settings.isProving,
    onInput: save,
    onOutput: save,
    smtCommand: settings.smtCommand,
    onReport: (report, obligation) => {
      for (const attempt of report.attempts) {
        if (attempt.kind === "decided") process.stdout.write(attempt.errorOutput);
        if (attempt.kind === "missing" && !missing.has(attempt.hint)) {
          missing.add(attempt.hint);
          process.stderr.write(`${attempt.reason}${attempt.hint}\n`);
        }
        if (attempt.kind === "unavailable") process.stderr.write(`${attempt.warning}\n`);
      }
      for (const warning of report.warnings) printWarning(warning, settings.isToolbox);
      if (!settings.isToolbox) return;
      if (obligation.kind.kind === "Error") return printFailedObligation(obligation, "user error");
      for (const attempt of report.attempts) printAttempt(obligation, attempt, settings.printing);
      if (report.obligation.status === "trivial")
        printObligationMessage(obligation, "trivial", ["prover:tlapm", "already:false"]);
    },
  });
  const theoryPath = `${directory}/${module.name}.thy`;
  fileSystem.writeFileSync(
    theoryPath,
    encodeProofTheory(module.name, reports, module.obligations, settings.backends),
  );
  console.log(`(* created new ${JSON.stringify(theoryPath)} *)`);
  knownResults.save(fingerprintsPath);
  console.log(`(* fingerprints written in ${JSON.stringify(fingerprintsPath)} *)`);
  if (!settings.isProving) return false;
  const unproved = reports.flatMap((report, index) =>
    "reason" in report.obligation ? [{ report, obligation: module.obligations[index] }] : [],
  );
  if (settings.isToolbox) {
    for (const entry of unproved.filter(
      (innerEntry) =>
        innerEntry.report.attempts.length === 0 && innerEntry.obligation.kind.kind !== "Error",
    ))
      printFailedObligation(entry.obligation, "unexpected error");
  }
  for (const entry of unproved.toReversed())
    console.error(
      `${getAtPrefix(entry.obligation.locus)}${renderDoc(format("[ERROR]: @[<v2>Could not prove or check:@,%a@]", printSequent(entry.obligation.sequent, settings.printing)), 35)}`,
    );
  const total = `${module.obligations.length} obligation${module.obligations.length > 1 ? "s" : ""}`;
  console.error(
    unproved.length === 0
      ? `${getAtPrefix(module.location)}[INFO]: All ${total} proved.`
      : `${getAtPrefix(module.location)}[ERROR]: ${unproved.length}/${total} failed.\nThere were backend errors processing module \`${JSON.stringify(module.name)}\`.`,
  );
  return unproved.length > 0;
};

const REWRITE_FLAGS = ["rwsetext", "rw", "rw+"];

const DEBUG_FLAGS = new Set([
  "tempfiles",
  "hidden",
  "alldefs",
  "rw+",
  "rw",
  "rwsetext",
  "disable_arithmetic",
  "no_smt_set_extensionality",
  "smarter_types",
]);

const runTlapm = async (args: string[]) => {
  const parsed = TLAPM_COMMAND.parse(args);
  const isProcessing = !parsed.has("-N") && !parsed.has("--summary");
  const debugFlags = new Set<string>();
  for (const flag of parsed.options.flatMap((option) =>
    option.name === "--debug" ? option.values.flatMap((value) => value.split(",")) : [],
  )) {
    if (flag.startsWith("-")) debugFlags.delete(flag.slice(1));
    else debugFlags.add(flag);
  }
  const printing = {
    isShowingHidden: debugFlags.has("hidden"),
    isShowingAllDefinitions: debugFlags.has("alldefs"),
  };
  const rewriteFlags = REWRITE_FLAGS.filter((flag) => debugFlags.has(flag));
  const isTyped = debugFlags.has("smarter_types") && !debugFlags.has("disable_arithmetic");
  // tla-ts rewrites sets before it types expressions, though tlapm types them first.
  const unsupportedFlag =
    isTyped && rewriteFlags.length > 0
      ? `smarter_types with --debug ${rewriteFlags.at(-1)}`
      : [...debugFlags].find((flag) => !DEBUG_FLAGS.has(flag));
  const argumentError = getArgumentError(args);
  if (argumentError !== undefined) {
    console.error(`tla tlapm: ${argumentError}.\n${getArgumentUsage()}`);
    return TLAPM_USAGE_STATUS;
  }
  if (parsed.has("--version")) {
    console.log(TLAPM_VERSION);
    return EXIT_STATUS.success;
  }
  if (parsed.get("--method")?.[0] === "help") {
    console.log(METHOD_HELP);
    return EXIT_STATUS.success;
  }
  const unsupported =
    parsed.unknown[0] ??
    (isProcessing && parsed.has("--printallobs") ? "--printallobs" : undefined) ??
    (unsupportedFlag === undefined ? undefined : `--debug ${unsupportedFlag}`);
  if (unsupported !== undefined) {
    console.error(`Error: tla tlapm does not support the tlapm option ${unsupported}.`);
    return 1;
  }
  const workers = Math.max(
    1,
    parseOcamlInt(parsed.get("--threads")?.[0] ?? "") ?? availableParallelism(),
  );
  const smtCommand = parsed.get("--solver")?.[0] ?? process.env.TLAPM_SMT_SOLVER;
  const isFlattened =
    !parsed.has("--noflatten") && ["yes", "true", undefined].includes(process.env.TLAPM_FLATTEN);
  if (parsed.has("--config")) {
    console.log(
      formatTlapmConfig({
        solvers: findSolvers(process.env),
        smtCommand,
        workers,
        isFlattened,
      }),
    );
    return EXIT_STATUS.success;
  }
  const files = getInputPaths(parsed.positionals)
    .map((input) => input.path)
    .reverse();
  if (files.length === 0) {
    console.error(USAGE);
    return 1;
  }
  const isToolbox = parsed.has("--toolbox") || parsed.has("--line");
  if (isToolbox) {
    console.log(
      `\n\\* TLAPM version ${TLAPM_VERSION}\n\\* launched at ${formatTlcDate(new Date())} with command line:\n\\* ${["tla", "tlapm", ...args].map(quoteShellArgument).join(" ")}\n`,
    );
  }
  const lines = parsed.options.reduce<LineRange>((range, option) => {
    const [start, end] = option.values.map((value) => parseOcamlInt(value) ?? 0);
    if (option.name === "--toolbox") return { start, end: end === 0 ? Infinity : end };
    if (option.name === "--line") return start === 0 ? WHOLE_MODULE : { start, end: start };
    return range;
  }, WHOLE_MODULE);
  const compiled = await compilePrograms(
    files,
    isProcessing && !parsed.has("--noproving"),
    workers,
  );
  const errorSettings: ObligationWarning[] = [];
  const generateRun = (run: ProofRun) => {
    const inputPaths = new Map<string, string>();
    const sourceFiles = new Set<string>();
    const readInputs = function* () {
      for (const file of run.files) {
        const input = run.readModule(file);
        if (!input) {
          console.error(`File "<unknown>":\nError: File ${JSON.stringify(file)} not found`);
          const message = `File ${file} not found`;
          errorSettings.push(getErrorSetting(undefined, `File "<unknown>"\n\n${message}`));
          throw new TlaProofError(message, { failure: "Module.Parser.parse_file" });
        }
        const shown =
          run.isSeparate && compiled.has(file)
            ? { ...input, file: join(dirname(file), input.file) }
            : input;
        if (shown.path !== undefined) inputPaths.set(shown.file, shown.path);
        yield shown;
      }
    };
    return getObligations(
      readInputs(),
      (name) => {
        const dependency = run.readModule(name);
        if (dependency?.path !== undefined) sourceFiles.add(dependency.path);
        return dependency;
      },
      {
        lines,
        printing,
        isRecursionOpaque: run.isCompiled,
        isContextPruned: run.isCompiled,
        onWarning: (warning) => {
          if (warning.channel === "error") errorSettings.push(warning);
          else printWarning(warning, isToolbox);
        },
      },
    ).map((module) => {
      const path = module.location && inputPaths.get(module.location.file);
      const shownPath = run.isSeparate && path !== undefined ? relative("", path) : undefined;
      return { module, path, shownPath, sourceFiles };
    });
  };
  const runs = planRuns(files, parsed, compiled);
  for (const run of runs) {
    for (const file of run.files) {
      const program = compiled.get(file);
      if (program === undefined) continue;
      if (run.isSeparate && program.notes.length > 0) console.log(`(* ${JSON.stringify(file)} *)`);
      printNotes(program);
    }
  }
  const generation = generateObligations(() => runs.flatMap(generateRun));
  if (generation.kind === "aborted") {
    const lastLocus = errorSettings.at(-1)?.locus;
    reportAbnormalEnding(
      generation.error,
      {
        location: lastLocus && getLocusText(lastLocus),
        message: errorSettings
          .toReversed()
          .map((setting) => `${setting.text}\n\n`)
          .join(""),
      },
      isToolbox,
    );
    return TLAPM_FAILURE_STATUS;
  }
  const modules = generation.value;
  const cacheDirectory =
    parsed.get("--cache-dir")?.[0] ?? process.env.TLAPM_CACHE_DIR ?? ".tlacache";
  const forgottenLines = parsed.get("--nofpl")?.map((value) => parseOcamlInt(value) ?? 0) ?? [0, 0];
  const methods = parsed.get("--method")?.[0];
  const settings: ProvingSettings = {
    isToolbox,
    isProving: !parsed.has("--noproving"),
    workers,
    isFingerprinted: (obligation) =>
      !parsed.has("--nofp") &&
      !(
        obligation.locus &&
        obligation.locus.startLine >= forgottenLines[0] &&
        obligation.locus.endLine <= forgottenLines[1]
      ),
    fingerprints: new Map(),
    backends: {
      defaultMethods: methods === undefined ? undefined : parseDefaultMethods(methods),
      stretch: parseOcamlFloat(parsed.get("--stretch")?.[0] ?? "1") ?? 1,
      isFlattened,
      smtLogic: debugFlags.has("disable_arithmetic")
        ? "UF"
        : (parsed.get("--smt-logic")?.[0] ?? "UFNIA"),
      smtEncoding: {
        isArithmetic: !debugFlags.has("disable_arithmetic"),
        rewriteLevel: REWRITE_FLAGS.findLastIndex((flag) => debugFlags.has(flag)) + 1,
        isSetExtensional: !debugFlags.has("no_smt_set_extensionality"),
        isTyped,
      },
    },
    printing,
    isKeepingFiles: debugFlags.has("tempfiles"),
    smtCommand,
  };
  const statuses: number[] = [];
  for (const generated of modules) {
    const module = generated.module;
    const shownPath = generated.shownPath;
    const folder = shownPath === undefined ? module.name : encodeURIComponent(shownPath);
    const directory = `${cacheDirectory}/${folder}.tlaps`;
    if (shownPath !== undefined) console.log(`(* proving ${JSON.stringify(shownPath)} *)`);
    const fingerprintsPath = `${directory}/fingerprints`;
    const loadedPath = parsed.get("--usefp")?.[0] ?? fingerprintsPath;
    fileSystem.mkdirSync(directory, { recursive: true });
    if (parsed.has("--cleanfp") && fileSystem.existsSync(fingerprintsPath)) {
      fileSystem.rmSync(fingerprintsPath);
      console.log(`(* fingerprints file ${JSON.stringify(fingerprintsPath)} removed *)`);
    }
    if (
      !parsed.has("--cleanfp") &&
      fileSystem.existsSync(loadedPath) &&
      module.summary.total !== 0
    ) {
      console.log(
        parsed.has("--nofp")
          ? `(* will not use fingerprints (because of option \`--nofp\`), but will now load fingerprints from the file \`${loadedPath}\`, in order to overwrite with the new fingerprints, and then save the results at the end. *)`
          : `(* loading fingerprints in ${JSON.stringify(loadedPath)} *)`,
      );
      const problem = loadFingerprints(settings.fingerprints, loadedPath, {
        isSafe: parsed.has("--safefp"),
      });
      if (problem !== undefined) console.error(problem);
    }
    if (parsed.has("--summary")) console.log(formatSummary(module));
    if (isToolbox) {
      for (const obligation of module.obligations)
        printObligationMessage(
          obligation,
          "to be proved",
          parsed.has("--printallobs") ? [`obl:${obligation.text}`] : [],
        );
      printToolboxMessage(["type:obligationsnumber", `count:${module.obligations.length}`]);
    }
    if (parsed.has("--strict"))
      statuses.push(
        ...checkStrictly(module, lines.start > 0 || lines.end < Infinity, parsed.has("--summary")),
      );
    if (!isProcessing) continue;
    // Deviation from tlapm: Its history can copy an unrelated file with the same name from the working directory.
    if (generated.path !== undefined) generated.sourceFiles.add(generated.path);
    saveHistory(fingerprintsPath, generated.sourceFiles);
    const proving = await proveModule(module, directory, fingerprintsPath, settings).then(
      (isFailed): Outcome<boolean> => ({ kind: "done", value: isFailed }),
      getAbortedOutcome,
    );
    if (proving.kind === "aborted") {
      const error = proving.error;
      console.error(`${getAtPrefix(error.locus)}Error: ${error.message}`);
      reportAbnormalEnding(
        error,
        { location: error.locus && getLocusText(error.locus), message: error.message },
        isToolbox,
      );
      return TLAPM_FAILURE_STATUS;
    }
    if (proving.value && parsed.has("--strict")) statuses.push(STRICT_EXIT_STATUS.failed);
    if (proving.value && !parsed.has("--strict") && !isToolbox) {
      console.error(UNPROVED_ENDING);
      return TLAPM_FAILURE_STATUS;
    }
  }
  return (
    Object.values(STRICT_EXIT_STATUS).find((status) => statuses.includes(status)) ??
    EXIT_STATUS.success
  );
};

export const runCli = async () => {
  streamWorkerOutput();
  process.exitCode = await reportErrors(() => runTlapm(process.argv.slice(3)));
};
