import { TlaError, TlaGraphError } from "../../errors";
import type { Environment } from "../../evaluate";
import { decodeGraph, encodeGraph, type EncodedGraph } from "../../graph-codec";
import type { PreparedModule } from "../../tlc/order";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "../../transfer";
import type { Value } from "../../values";
import { type CodeRows, installCodeStore, shareCodeRows } from "./code-store";
import type { JsTlaRuntime } from "./prepare";
import { layOutCode } from "./program-code";

type WorkerModule =
  | { kind: "runtime"; name: string }
  | { kind: "view"; names: readonly string[]; leaves: readonly string[] }
  | { kind: "layout"; rows: CodeRows; parts: readonly (string | number)[] }
  | { kind: "program" };

interface ProgramModule {
  name: string;
  module: PreparedModule["module"];
  levels: PreparedModule["levels"];
  texts: PreparedModule["texts"];
  hasLetInstances: PreparedModule["hasLetInstances"];
  checkedLiterals: PreparedModule["checkedLiterals"];
}

export interface WorkerProgram {
  modules: WorkerModule[];
  graph: EncodedGraph;
  valued: [module: number, definition: number][];
  values: EncodedStates;
}

const getWorkerModule = (prepared: PreparedModule): WorkerModule =>
  prepared.view !== undefined
    ? { kind: "view", names: prepared.view.names, leaves: prepared.view.leaves }
    : prepared.layout !== undefined
      ? { kind: "layout", rows: shareCodeRows(prepared.layout.rows), parts: prepared.layout.parts }
      : prepared.facts !== undefined
        ? { kind: "runtime", name: prepared.name }
        : { kind: "program" };

const isOwnModule = (workerModule: WorkerModule) =>
  workerModule.kind === "layout" || workerModule.kind === "program";

const encodeValues = (entries: { key: [number, number]; value: Value }[]) => {
  const encoder = createStateEncoder();
  const kept = encoder.encodeEach(entries.map((entry) => entry.value));
  return { valued: kept.map((index) => entries[index].key), values: encoder.finish() };
};

export const encodeWorkerModules = (preparedModules: readonly PreparedModule[]) => {
  const modules = preparedModules.map(getWorkerModule);
  const programs = preparedModules.filter((_prepared, index) => modules[index].kind === "program");
  const definitions = new Set<object>(programs.flatMap((prepared) => prepared.module.definitions));
  const graph = encodeGraph(
    programs.map((prepared): ProgramModule => ({
      name: prepared.name,
      module: prepared.module,
      levels: prepared.levels,
      texts: prepared.texts,
      hasLetInstances: prepared.hasLetInstances,
      checkedLiterals: prepared.checkedLiterals,
    })),
    (holder, key) => key === "body" && definitions.has(holder),
  );
  return { modules, graph };
};

export const createWorkerProgram = (
  written: ReturnType<typeof encodeWorkerModules>,
  preparedModules: readonly PreparedModule[],
  environment: Environment,
): WorkerProgram => {
  const programs = preparedModules.filter((_prepared, index) =>
    isOwnModule(written.modules[index]),
  );
  const entries = programs.flatMap((prepared, moduleIndex) =>
    prepared.module.definitions.flatMap(
      (definition, definitionIndex): { key: [number, number]; value: Value }[] => {
        const id = environment.facts.ids.get(definition);
        const value = id === undefined ? undefined : environment.startupValues[id];
        return value === undefined ? [] : [{ key: [moduleIndex, definitionIndex], value }];
      },
    ),
  );
  return { ...written, ...encodeValues(entries) };
};

const withoutText = (prepared: Omit<PreparedModule, "text" | "tokens">): PreparedModule => ({
  ...prepared,
  get text(): string {
    throw new TlaError("A check's worker doesn't hold its program's text.");
  },
  tokens: [],
});

export const readWorkerProgram = (
  program: WorkerProgram,
  runtime: JsTlaRuntime,
): PreparedModule[] => {
  const programs = decodeGraph(program.graph);
  if (!Array.isArray(programs)) throw new TlaGraphError("A worker's program holds no modules");
  let next = 0;
  return program.modules.map((workerModule) => {
    if (workerModule.kind === "view")
      return runtime.getView(workerModule.names, workerModule.leaves);
    if (workerModule.kind === "layout") {
      installCodeStore(workerModule.rows);
      const code = layOutCode(workerModule.parts);
      return withoutText({
        name: "ProgramCode",
        module: code.laidOut.module,
        levels: undefined,
        texts: code.laidOut.texts,
        ...code.facts,
      });
    }
    if (workerModule.kind === "runtime") {
      const prepared =
        runtime.modules.find((module) => module.name === workerModule.name) ??
        runtime.getExtension(workerModule.name);
      if (prepared === undefined) {
        throw new TlaError(`A worker's runtime has no module ${workerModule.name}.`);
      }
      return prepared;
    }
    return withoutText(programs[next++]);
  });
};

export const installWorkerValues = (
  program: WorkerProgram,
  preparedModules: readonly PreparedModule[],
  environment: Environment,
) => {
  const programs = preparedModules.filter((_prepared, index) =>
    isOwnModule(program.modules[index]),
  );
  const values = createStateDecoder(program.valued.length)(program.values)[0] ?? [];
  for (const [index, key] of program.valued.entries()) {
    const definition = programs[key[0]].module.definitions[key[1]];
    const id = environment.facts.ids.get(definition);
    if (id !== undefined) environment.startupValues[id] = values[index];
  }
};
