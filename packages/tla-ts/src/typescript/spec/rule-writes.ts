import ts from "@typescript/typescript6";
import { CALL_NAME } from "../../contracts/lowered-tags";
import { TlaTypeScriptError } from "../../errors";
import { skipCasts } from "../context";
import { getRoot, getWritten, getWrittenRoots, type GetSymbol, type Written } from "./state-writes";

interface RuleWritesOptions {
  getSymbol: GetSymbol;
  findWrites: (node: ts.Node) => Written[];
  isState: (symbol: ts.Symbol) => boolean;
  getCallee: (call: ts.CallExpression) => ts.Node | undefined;
}

export const getBound = (node: ts.Node | undefined): ts.Node | undefined => {
  let current = node;
  while (
    current !== undefined &&
    (ts.isBindingElement(current) ||
      ts.isObjectBindingPattern(current) ||
      ts.isArrayBindingPattern(current))
  )
    current = current.parent;
  return current;
};

const isContractRule = (node: ts.Node) =>
  ts.isArrowFunction(node) && node.parameters[1]?.name.getText() === CALL_NAME;

export const createRuleWrites = (options: RuleWritesOptions) => {
  const isStateReference = (node: ts.Expression, visited: Set<ts.Node>): boolean => {
    let current = node;
    for (;;) {
      if (!ts.isIdentifier(current)) return false;
      const symbol = options.getSymbol(current);
      if (symbol === undefined) return false;
      if (options.isState(symbol)) return true;
      const declaration = getBound(symbol.valueDeclaration);
      if (
        declaration === undefined ||
        !ts.isVariableDeclaration(declaration) ||
        (declaration.parent.flags & ts.NodeFlags.Const) === 0 ||
        declaration.initializer === undefined ||
        visited.has(declaration)
      ) {
        return false;
      }
      visited.add(declaration);
      current = getRoot(skipCasts(declaration.initializer));
    }
  };

  const getWrittenState = (node: ts.Node): ts.Identifier | undefined => {
    const written = getWritten(node);
    const root =
      written === undefined
        ? undefined
        : getWrittenRoots(written).find(
            (candidate): candidate is ts.Identifier =>
              ts.isIdentifier(candidate) && isStateReference(candidate, new Set()),
          );
    if (root !== undefined) return root;
    return options
      .findWrites(node)
      .map((found) => found.name)
      .filter(ts.isIdentifier)
      .find((name) => isStateReference(name, new Set()));
  };

  const rejectAssignment = (node: ts.Node): void => {
    const target = ts.isCallExpression(node)
      ? undefined
      : ts.isDeleteExpression(node)
        ? node.expression
        : getWritten(node);
    if (
      target !== undefined &&
      (getWrittenState(node) !== undefined ||
        options.findWrites(node).some((owner) => isContractRule(owner.parent)))
    ) {
      throw new TlaTypeScriptError(
        `A rule may only read the state, and this one changes ${target.getText()}: write === to compare, or call a function that makes the change`,
        node,
      );
    }
    ts.forEachChild(node, rejectAssignment);
  };

  const rejectContractAssignments = (node: ts.Node): void =>
    isContractRule(node)
      ? rejectAssignment(node)
      : ts.forEachChild(node, rejectContractAssignments);

  const findWrittenState = (node: ts.Node, visited: Set<ts.Node>): ts.Identifier | undefined => {
    const written = getWrittenState(node);
    if (written !== undefined) return written;
    if (ts.isCallExpression(node)) {
      const callee = options.getCallee(node);
      if (callee !== undefined && !visited.has(callee)) {
        visited.add(callee);
        const found = findWrittenState(callee, visited);
        if (found !== undefined) return found;
      }
    }
    return ts.forEachChild(node, (child) => findWrittenState(child, visited));
  };

  return { rejectAssignment, rejectContractAssignments, findWrittenState };
};
