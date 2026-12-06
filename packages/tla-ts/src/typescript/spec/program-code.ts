import type { Module } from "../../ast";
import type { ModuleTexts, PreparedModule } from "../../tlc/order";
import { layOutStoredModule } from "./code-tree";
import { type CodeNode, getCodeStore } from "./code-store";

// A scope of its own, so that V8's closure context for getText doesn't hold compileToJsTla's files.
const getProgramCode = (
  module: Module,
  texts: ModuleTexts,
  getText: () => string,
  facts: Pick<PreparedModule, "hasLetInstances" | "checkedLiterals" | "layout">,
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

export const layOutCode = (parts: readonly (string | CodeNode)[]) => {
  const laidOut = layOutStoredModule("ProgramCode", parts);
  return {
    laidOut,
    facts: {
      hasLetInstances: parts.some((part) => typeof part === "string" && /\bINSTANCE\b/.test(part)),
      checkedLiterals: getCodeStore().isEveryNumberTlc() ? new Set(laidOut.trees) : undefined,
    },
  };
};

export const layOutProgramCode = (parts: readonly (string | CodeNode)[]) => {
  const code = layOutCode(parts);
  const laidOut = code.laidOut;
  return {
    laidOut,
    ...getProgramCode(laidOut.module, laidOut.texts, laidOut.getText, {
      ...code.facts,
      layout: { rows: getCodeStore().getRows(), parts },
    }),
  };
};
