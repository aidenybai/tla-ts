import { type LetOwners, type LocalFacts, noteLetOwners } from "../../dependencies";
import { TlaError, TlaGraphError } from "../../errors";
import { decodeGraph, encodeGraph, type EncodedGraph } from "../../graph-codec";
import { getBuiltBody } from "../../lazy-body";
import { type PlainRecord, replayDefinitionNames } from "../../plain-module";
import { shareNumbers } from "../../transfer";
import type { PreparedModule } from "../../tlc/order";
import { type CodeRows, installCodeStore, shareCodeRows } from "./code-store";
import { layOutLazyModule, type ShippedLayout } from "./code-tree";
import type { JsTlaRuntime } from "./prepare";
import { getCodeFacts } from "./program-code";

type WorkerModule =
  | { kind: "runtime"; name: string }
  | { kind: "view"; names: readonly string[]; leaves: readonly string[] }
  | {
      kind: "layout";
      rows: CodeRows;
      parts: readonly (string | number)[];
      shipped: ShippedLayout;
      texts: PreparedModule["texts"];
    }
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

const getWorkerModule = (prepared: PreparedModule): WorkerModule =>
  prepared.view !== undefined
    ? { kind: "view", names: prepared.view.names, leaves: prepared.view.leaves }
    : prepared.layout !== undefined
      ? {
          kind: "layout",
          rows: shareCodeRows(prepared.layout.rows),
          parts: prepared.layout.parts,
          shipped: {
            lines: shareNumbers(Int32Array, prepared.layout.shipped.lines),
            columns: shareNumbers(Int32Array, prepared.layout.shipped.columns),
            endColumns: shareNumbers(Int32Array, prepared.layout.shipped.endColumns),
            trees: shareNumbers(Int32Array, prepared.layout.shipped.trees),
            recordFields: prepared.layout.shipped.recordFields,
          },
          texts: prepared.texts,
        }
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
      const letOwners: LetOwners = new WeakMap();
      const laidOut = layOutLazyModule(
        "ProgramCode",
        workerModule.parts,
        workerModule.shipped,
        (definition, names) => {
          if (names >= 0 && program.plain !== undefined) {
            replayDefinitionNames(definition, program.plain, names);
          }
          noteLetOwners(definition, letOwners);
        },
      );
      for (const definition of laidOut.module.definitions) {
        if (getBuiltBody(definition) !== undefined) noteLetOwners(definition, letOwners);
      }
      return withoutText({
        name: "ProgramCode",
        module: laidOut.module,
        levels: undefined,
        texts: workerModule.texts,
        ...getCodeFacts(workerModule.parts, laidOut.trees),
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
