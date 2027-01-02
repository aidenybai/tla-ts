import ts from "@typescript/typescript6";
import { skipCasts } from "../context";

const getConstantValue = (symbol: ts.Symbol) => {
  const declaration = symbol.valueDeclaration;
  return declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0
    ? declaration.initializer
    : undefined;
};

const isFixed = (symbol: ts.Symbol) =>
  getConstantValue(symbol) !== undefined ||
  (symbol.valueDeclaration !== undefined && ts.isFunctionDeclaration(symbol.valueDeclaration));

const getNamed = (checker: ts.TypeChecker, node: ts.Expression) => {
  const symbol = checker.getSymbolAtLocation(node);
  return symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;
};

const isModuleExport = (checker: ts.TypeChecker, node: ts.Expression) =>
  ts.isPropertyAccessExpression(node) &&
  ((getNamed(checker, node.expression)?.flags ?? 0) & ts.SymbolFlags.ValueModule) !== 0;

export const getOriginalSymbol = (checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol => {
  const seen = new Set<ts.Symbol>();
  let current = symbol;
  while (!seen.has(current)) {
    seen.add(current);
    const written = getConstantValue(current);
    if (written === undefined) return current;
    const value = skipCasts(written);
    const named =
      ts.isIdentifier(value) || isModuleExport(checker, value)
        ? getNamed(checker, value)
        : undefined;
    if (named === undefined || !isFixed(named)) return current;
    current = named;
  }
  return current;
};
