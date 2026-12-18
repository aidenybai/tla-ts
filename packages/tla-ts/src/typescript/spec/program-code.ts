import type { Module, OperatorDefinition } from "../../ast";
import { type LetOwners, noteLetOwners } from "../../dependencies";
import type { ModuleTexts, PreparedModule } from "../../tlc/order";
import { layOutStoredModule } from "./code-tree";
import { type CodeNode, getCodeStore } from "./code-store";

// A scope of its own, so that V8's closure context for getText doesn't hold compileToJsTla's files.
const getProgramCode = (
  module: Module,
  texts: ModuleTexts,
  getText: () => string,
  facts: Pick<
    PreparedModule,
    "hasLetInstances" | "checkedLiterals" | "isStoredLiteralsChecked" | "layout" | "letOwners"
  >,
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

export const getCodeFacts = (
  parts: readonly (string | number)[],
  _trees: readonly OperatorDefinition[],
) => ({
  hasLetInstances: parts.some((part) => typeof part === "string" && /\bINSTANCE\b/.test(part)),
  isStoredLiteralsChecked: getCodeStore().isEveryNumberTlc() ? true : undefined,
});

export const layOutProgramCode = (parts: readonly (string | CodeNode)[]) => {
  const letOwners: LetOwners = new WeakMap();
  const laidOut = layOutStoredModule("ProgramCode", parts, (definition) => {
    noteLetOwners(definition, letOwners);
  });
  return {
    laidOut,
    ...getProgramCode(laidOut.module, laidOut.texts, laidOut.getText, {
      ...getCodeFacts(parts, laidOut.trees),
      layout: { rows: getCodeStore().getRowsView(), parts, shipped: laidOut.shipped },
      letOwners,
    }),
  };
};
