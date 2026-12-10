import type { Module, OperatorDefinition } from "../../ast";
import { createDispatchTable } from "../../step-engine/dispatch-table";
import type { ModuleTexts, PreparedModule } from "../../tlc/order";
import { layOutStoredModule } from "./code-tree";
import { type CodeNode, getCodeStore } from "./code-store";

// A scope of its own, so that V8's closure context for getText doesn't hold compileToJsTla's files.
const getProgramCode = (
  module: Module,
  texts: ModuleTexts,
  getText: () => string,
  facts: Pick<PreparedModule, "hasLetInstances" | "checkedLiterals" | "dispatches" | "layout">,
) => {
  const programCode: PreparedModule = {
    name: "ProgramCode",
    get text() {
      return getText();
    },
    tokens: [],
    module,
    levels: undefined,
    texts,
    ...facts,
  };
  return {
    programCode,
    loadModule: (name: string) => (name === "ProgramCode" ? getText() : undefined),
  };
};

const DISPATCHES = new Set([
  "ProgramCallCode",
  "ProgramInstantiateCode",
  "ProgramRunBody",
  "ProgramLoopIteration",
  "ProgramModuleDeclarations",
]);

interface LaidOutCode {
  module: Module;
  trees: readonly OperatorDefinition[];
}

export const getCodeFacts = (parts: readonly (string | number)[], laidOut: LaidOutCode) => ({
  hasLetInstances: parts.some((part) => typeof part === "string" && /\bINSTANCE\b/.test(part)),
  checkedLiterals: getCodeStore().isEveryNumberTlc() ? new Set(laidOut.trees) : undefined,
  dispatches: new Map(
    laidOut.module.definitions.flatMap((definition) => {
      const table =
        definition.kind === "Operator" && DISPATCHES.has(definition.name)
          ? createDispatchTable(definition)
          : undefined;
      return table === undefined ? [] : [[definition.name, table] as const];
    }),
  ),
});

export const layOutProgramCode = (parts: readonly (string | CodeNode)[]) => {
  const laidOut = layOutStoredModule("ProgramCode", parts);
  return {
    laidOut,
    ...getProgramCode(laidOut.module, laidOut.texts, laidOut.getText, {
      ...getCodeFacts(parts, laidOut),
      layout: { rows: getCodeStore().getRows(), parts, shipped: laidOut.shipped },
    }),
  };
};
