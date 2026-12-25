import { type ModelConfig, parseConfig } from "./config";
import type { PreparedModule } from "./tlc/order";
import type { TlcVersion } from "./tlc/version";
import type { Value } from "./values";
import { TlaTypeScriptError } from "./errors";
import type { ProveOptions } from "./prover/prove";
import type { JsTlaRuntime } from "./typescript/spec/prepare-fast";

export interface CompileOptions {
  source: string;
  fileName?: string;
  libraries?: ReadonlyMap<string, string>;
  files?: ReadonlyMap<string, string>;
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
}

const acceptedCompiledSpecs = new WeakMap<
  readonly PreparedModule[],
  {
    readonly source: string;
    readonly config: string;
    readonly program?: CompileOptions;
    /** Compiles the program for the full engine where the fast one stopped with this message. */
    readonly recompile?: (stopMessage: string) => CompiledSpec | undefined;
  }
>();

export const markAcceptedCompiledSpec = (
  preparedModules: readonly PreparedModule[],
  source: string,
  config: string,
  program?: CompileOptions,
  recompile?: (stopMessage: string) => CompiledSpec | undefined,
) => {
  acceptedCompiledSpecs.set(preparedModules, { source, config, program, recompile });
};

const isPreparedModules = (value: unknown): value is readonly PreparedModule[] =>
  Array.isArray(value);

/** The TypeScript that compile() compiled into a spec that prove() is given, by the spec's source and prepared modules. */
export const getCompiledProgram = (spec: ProveOptions): CompileOptions | undefined => {
  if (!("preparedModules" in spec) || !isPreparedModules(spec.preparedModules)) return undefined;
  const accepted = acceptedCompiledSpecs.get(spec.preparedModules);
  return accepted?.source === spec.source ? accepted.program : undefined;
};

const getAcceptedSpec = (
  preparedModules: readonly PreparedModule[],
  source: unknown,
  config: unknown,
) => {
  const accepted = acceptedCompiledSpecs.get(preparedModules);
  return accepted?.source === source && accepted?.config === config ? accepted : undefined;
};

export const isAcceptedCompiledSpec = (
  preparedModules: readonly PreparedModule[],
  source: unknown,
  config: unknown,
): boolean => getAcceptedSpec(preparedModules, source, config) !== undefined;

export const recompileStoppedSpec = (
  preparedModules: readonly PreparedModule[],
  source: unknown,
  config: unknown,
  stopMessage: string,
) => getAcceptedSpec(preparedModules, source, config)?.recompile?.(stopMessage);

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

let jsTlaRuntime: JsTlaRuntime | undefined;

export const getJsTlaRuntime = async () => {
  if (jsTlaRuntime !== undefined) return jsTlaRuntime;
  const path = globalThis.process?.getBuiltinModule?.("node:path");
  if (path === undefined) {
    throw new TlaTypeScriptError("tla-ts can't compile TypeScript outside Node yet");
  }
  const directory = path.join(import.meta.dirname, "../ecmascript");
  if (globalThis.process.env.TLA_TS_RUNTIME_DIFFERENTIAL === undefined) {
    const fast = await import("./typescript/spec/prepare-fast");
    const prepared = fast.tryPrepareFastRuntime(directory);
    if (prepared !== undefined) {
      jsTlaRuntime = prepared;
      return jsTlaRuntime;
    }
  }
  const prepare = await import("./typescript/spec/prepare");
  jsTlaRuntime =
    globalThis.process.env.TLA_TS_RUNTIME_DIFFERENTIAL === undefined
      ? prepare.prepareRuntime(directory)
      : prepare.prepareDifferentialRuntime(directory);
  return jsTlaRuntime;
};

export const compile = async (options: CompileOptions): Promise<CompiledSpec> => {
  const runtime = await getJsTlaRuntime();
  const api = await import("./typescript/spec/api");
  return api.compileJsTla(options, runtime);
};
