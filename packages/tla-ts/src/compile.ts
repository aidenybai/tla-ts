import { type ModelConfig, parseConfig } from "./config";
import type { PreparedModule } from "./tlc/order";
import type { TlcVersion } from "./tlc/version";
import type { Value } from "./values";
import { TlaTypeScriptError } from "./errors";
import { getSlashPath } from "./paths";
import type { ProveOptions } from "./prover/prove";
import type { ExportCounts } from "./typescript/spec/export-lines";
import type { JsTlaRuntime } from "./typescript/spec/prepare-fast";
import type { WebProgramRuntime } from "./typescript/spec/web-program";

export interface CompileOptions {
  source: string;
  fileName?: string;
  libraries?: ReadonlyMap<string, string>;
  files?: ReadonlyMap<string, string>;
}

interface ProgramSettings {
  isLowerable: boolean;
}

export interface CompiledSpec {
  name: string;
  source: string;
  config: string;
  loadModule: (name: string) => string | undefined;
  preparedModules: PreparedModule[];
  /** Recompiles the spec with the eval and Function strings and the host's Intl answers that its check learned. */
  learnKeys?: (keys: readonly (Value | undefined)[]) => CompiledSpec | Promise<CompiledSpec>;
  /** The host's answer, as TLA+, to a key of HostLearn that the spec's tables leave out. */
  answerHost?: (key: Value) => string | undefined;
  /** The view that hides only the order in which node:zlib's work finished, where the compiler added one. */
  orderView?: string;
}

interface CheckedProgram {
  exportCounts: ExportCounts | undefined;
  name: string;
  notes: readonly string[];
  assuming: readonly string[];
}

const acceptedCompiledSpecs = new WeakMap<
  readonly PreparedModule[],
  {
    readonly source: string;
    readonly config: string;
    readonly program?: CompileOptions;
    readonly loadModule?: CompiledSpec["loadModule"];
    /** Compiles the program for the full engine where the fast one stopped with this message. */
    readonly recompile?: (stopMessage: string) => CompiledSpec | undefined;
    /** Compiles the program with what a comparison with a trace reads. */
    readonly compileTraced?: () => CompiledSpec;
    readonly checked?: CheckedProgram;
  }
>();

export const markAcceptedCompiledSpec = (
  preparedModules: readonly PreparedModule[],
  source: string,
  config: string,
  program?: CompileOptions,
  loadModule?: CompiledSpec["loadModule"],
  recompile?: (stopMessage: string) => CompiledSpec | undefined,
  compileTraced?: () => CompiledSpec,
) => {
  acceptedCompiledSpecs.set(preparedModules, {
    source,
    config,
    program,
    loadModule,
    recompile,
    compileTraced,
  });
};

export const getAcceptedCompiledSpec = (preparedModules: readonly PreparedModule[]) =>
  acceptedCompiledSpecs.get(preparedModules);

const isPreparedModules = (value: unknown): value is readonly PreparedModule[] =>
  Array.isArray(value);

/** The TypeScript that compile() compiled into a spec that prove() is given, by the spec's source and prepared modules. */
export const getCompiledProgram = (spec: ProveOptions): CompileOptions | undefined => {
  if (!("preparedModules" in spec) || !isPreparedModules(spec.preparedModules)) return undefined;
  const accepted = acceptedCompiledSpecs.get(spec.preparedModules);
  return accepted?.source === spec.source ? accepted.program : undefined;
};

const getConstantLines = (config: string | ModelConfig, version: TlcVersion | undefined) => {
  const parsed = typeof config === "string" ? parseConfig(config, version) : config;
  return new Set(
    [...parsed.constants, ...parsed.substitutions].map((constant) => JSON.stringify(constant)),
  );
};

export const isProgramReplaced = (
  preparedModules: readonly PreparedModule[],
  config: string | ModelConfig,
  version: TlcVersion | undefined,
) => {
  const generated = acceptedCompiledSpecs.get(preparedModules)?.config;
  if (generated === undefined || generated === config) return false;
  const generatedLines = getConstantLines(generated, version);
  const lines = getConstantLines(config, version);
  return lines.size !== generatedLines.size || [...lines].some((line) => !generatedLines.has(line));
};

export const carryConfigEdits = <Config extends ModelConfig>(
  edited: Config,
  generated: Config,
  recompiled: Config,
): Config | undefined => {
  const carried = { ...recompiled };
  for (const field in generated) {
    const generatedText = JSON.stringify(generated[field]);
    if (JSON.stringify(edited[field]) === generatedText) continue;
    if (JSON.stringify(recompiled[field]) !== generatedText) return undefined;
    carried[field] = edited[field];
  }
  return carried;
};

let jsTlaRuntime: JsTlaRuntime | undefined;

export const getJsTlaRuntime = async () => {
  if (jsTlaRuntime !== undefined) return jsTlaRuntime;
  const path = globalThis.process?.getBuiltinModule?.("node:path");
  if (path === undefined) {
    throw new TlaTypeScriptError("tla-ts can't compile TypeScript outside Node yet");
  }
  const directory = path.join(import.meta.dirname, "../ecmascript");
  if (globalThis.process.env.TLA_TS_RUNTIME_DIFFERENTIAL !== undefined) {
    const prepare = await import("./typescript/spec/prepare");
    jsTlaRuntime = prepare.prepareDifferentialRuntime(directory);
    return jsTlaRuntime;
  }
  const fast = await import("./typescript/spec/prepare-fast");
  const host = fast.readBuiltHost(directory);
  const globals = await fast.getHostGlobals(host?.prepared);
  jsTlaRuntime =
    host === undefined
      ? (await import("./typescript/spec/prepare")).prepareRuntime(directory, globals)
      : fast.startBuiltRuntime(host, globals);
  return jsTlaRuntime;
};

export const prepareWebRuntime = async (): Promise<WebProgramRuntime> => {
  const path = globalThis.process.getBuiltinModule("node:path");
  const program = await import("./typescript/spec/web-program");
  return program.createWebRuntime(path.join(import.meta.dirname, "../ecmascript"));
};

export const compileProgram = async (
  options: CompileOptions,
  settings: ProgramSettings,
): Promise<CompiledSpec> => {
  const runtime = await getJsTlaRuntime();
  const api = await import("./typescript/spec/api");
  const compiled = api.compileJsTla(options, runtime, {
    isLowerable: settings.isLowerable,
    isEnvironmentLearned: true,
  });
  const accepted = acceptedCompiledSpecs.get(compiled.preparedModules);
  if (accepted !== undefined) {
    const fileName = getSlashPath(options.fileName ?? "spec.ts");
    acceptedCompiledSpecs.set(compiled.preparedModules, {
      ...accepted,
      checked: {
        exportCounts: compiled.exportCounts,
        name: fileName.slice(fileName.lastIndexOf("/") + 1),
        notes: compiled.notes,
        assuming: compiled.assuming,
      },
    });
  }
  return compiled;
};

export const compile = (options: CompileOptions) => compileProgram(options, { isLowerable: true });
