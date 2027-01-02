import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { getAnyFunction } from "../context";
import { createRuleWrites, getBound } from "../spec/rule-writes";
import { createStateWrites } from "../spec/state-writes";

const isModuleVariable = (symbol: ts.Symbol) => {
  const declaration = getBound(symbol.valueDeclaration);
  return (
    declaration !== undefined &&
    !declaration.getSourceFile().isDeclarationFile &&
    (ts.isClassDeclaration(declaration)
      ? ts.isSourceFile(declaration.parent)
      : ts.isVariableDeclaration(declaration) &&
        ts.isVariableStatement(declaration.parent.parent) &&
        ts.isSourceFile(declaration.parent.parent.parent))
  );
};

const getRule = (checker: ts.TypeChecker, node: ts.Node) => {
  const body = ts.isVariableDeclaration(node) ? node.initializer : undefined;
  return (
    (body !== undefined && ts.isIdentifier(body)
      ? getAnyFunction(getValueSymbol(checker, body)?.valueDeclaration)
      : undefined) ?? node
  );
};

/** Finds what the code of laws, invariants and contracts writes to the variables of the program's modules. */
export const createRuleState = (checker: ts.TypeChecker, files: readonly ts.SourceFile[]) => {
  const getSymbol = (node: ts.Node) => getValueSymbol(checker, node);
  const writes = createRuleWrites({
    getSymbol,
    findWrites: createStateWrites(getSymbol, ts.isSourceFile),
    isState: isModuleVariable,
    getCallee: (call) => getAnyFunction(getSymbol(call.expression)?.valueDeclaration),
  });
  return {
    rejectContractAssignments: () => {
      for (const file of files) {
        if (!file.isDeclarationFile) writes.rejectContractAssignments(file);
      }
    },
    rejectAssignment: (node: ts.Node) => writes.rejectAssignment(getRule(checker, node)),
    findChanged: (node: ts.Node) =>
      writes.findWrittenState(getRule(checker, node), new Set())?.text,
  };
};
