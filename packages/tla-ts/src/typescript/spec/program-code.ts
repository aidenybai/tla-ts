import type { Module } from "../../ast";
import type { ModuleTexts, PreparedModule } from "../../tlc/order";
import { layOutStoredModule } from "./code-tree";
import { type CodeNode, getCodeStore } from "./code-store";

// A scope of its own, so that V8's closure context for getText doesn't hold compileToJsTla's files.
const getProgramCode = (
  module: Module,
  texts: ModuleTexts,
  getText: () => string,
  facts: Pick<PreparedModule, "hasLetInstances" | "checkedLiterals" | "layout" | "storedBodies">,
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

export const layOutProgramCode = (parts: readonly (string | CodeNode)[]) => {
  const store = getCodeStore();
  const laidOut = layOutStoredModule("ProgramCode", parts);
  const code = getProgramCode(laidOut.module, laidOut.texts, laidOut.getText, {
    hasLetInstances: parts.some((part) => typeof part === "string" && /\bINSTANCE\b/.test(part)),
    checkedLiterals: store.isEveryNumberTlc() ? new Set(laidOut.trees) : undefined,
    layout: { rows: store.getRows(), parts },
    storedBodies: laidOut.bodies,
  });
  return { laidOut, ...code };
};
