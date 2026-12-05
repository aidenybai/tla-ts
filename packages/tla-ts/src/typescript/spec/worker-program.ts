import { afterBodyBuilt } from "../../ast";
import { type LetOwners, type LocalFacts, noteLetOwners } from "../../dependencies";
import { TlaError, TlaGraphError } from "../../errors";
import type { Environment } from "../../evaluate";
import { decodeGraph, encodeGraph, type EncodedGraph } from "../../graph-codec";
import type { PlainRecord } from "../../plain-module";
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
  plain?: PlainRecord;
  localFacts?: LocalFacts;
}

export interface WorkerValues {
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

export const encodeWorkerModules = (preparedModules: readonly PreparedModule[]): WorkerProgram => {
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

export const encodeWorkerValues = (
  preparedModules: readonly PreparedModule[],
  environment: Environment,
) => {
  const entries = preparedModules.flatMap((prepared, moduleIndex) =>
    prepared.module.definitions.flatMap(
      (definition, definitionIndex): { key: [number, number]; value: Value }[] => {
        const id = environment.facts.ids.get(definition);
        const value = id === undefined ? undefined : environment.startupValues[id];
        return value === undefined ? [] : [{ key: [moduleIndex, definitionIndex], value }];
      },
    ),
  );
  const encoder = createStateEncoder();
  const kept = encoder.encodeEach(entries.map((entry) => entry.value));
  const values: WorkerValues = {
    valued: kept.map((index) => entries[index].key),
    values: encoder.finish(),
  };
  return { values, objects: encoder.getObjects() };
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
      const letOwners: LetOwners = new WeakMap();
      for (const definition of code.laidOut.module.definitions) {
        afterBodyBuilt(definition, () => noteLetOwners(definition, letOwners));
      }
      return withoutText({
        name: "ProgramCode",
        module: code.laidOut.module,
        levels: undefined,
        texts: code.laidOut.texts,
        ...code.facts,
        plain: program.plain,
        letOwners,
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
  values: WorkerValues,
  preparedModules: readonly PreparedModule[],
  environment: Environment,
) => {
  const objectLists: object[][] = [];
  const decoded = createStateDecoder(values.valued.length)(values.values, [], objectLists)[0] ?? [];
  for (const [index, key] of values.valued.entries()) {
    const definition = preparedModules[key[0]].module.definitions[key[1]];
    const id = environment.facts.ids.get(definition);
    if (id !== undefined) environment.startupValues[id] = decoded[index];
  }
  return objectLists[0] ?? [];
};
