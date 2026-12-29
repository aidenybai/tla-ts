import ts from "@typescript/typescript6";
import { getAnyFunction, getBoundNames, getPassedParameters, skipCasts } from "../context";
import { type Lookup, readLookups } from "./guards";
import { BOTH_FORMAT } from "./skipped-members";

const MOST_NAMED = 3;

const CHOICES = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.CommaToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const ASSIGNMENTS = new Set([
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

export interface MissedLookups {
  name: string;
  collections: readonly string[];
}

const getSources = (node: ts.Expression): ts.Identifier[] => {
  const value = skipCasts(node);
  if (ts.isIdentifier(value)) return [value];
  if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
    return getSources(value.expression);
  }
  if (ts.isConditionalExpression(value)) {
    return [...getSources(value.whenTrue), ...getSources(value.whenFalse)];
  }
  if (ts.isBinaryExpression(value) && CHOICES.has(value.operatorToken.kind)) {
    return [...getSources(value.left), ...getSources(value.right)];
  }
  if (ts.isObjectLiteralExpression(value)) {
    return value.properties.flatMap((property) =>
      ts.isPropertyAssignment(property)
        ? getSources(property.initializer)
        : ts.isShorthandPropertyAssignment(property)
          ? [property.name]
          : ts.isSpreadAssignment(property)
            ? getSources(property.expression)
            : [],
    );
  }
  return ts.isArrayLiteralExpression(value)
    ? value.elements.flatMap((element) =>
        getSources(ts.isSpreadElement(element) ? element.expression : element),
      )
    : [];
};

const getAssigned = (declaration: ts.Declaration) =>
  ts.isShorthandPropertyAssignment(declaration)
    ? declaration.name
    : ts.isVariableDeclaration(declaration) ||
        ts.isPropertyAssignment(declaration) ||
        ts.isPropertyDeclaration(declaration)
      ? declaration.initializer
      : undefined;

const isInFunction = (declaration: ts.Node) =>
  ts.findAncestor(declaration.parent, ts.isFunctionLike) !== undefined;

export const createPassedLookups = (
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  getAliased: (symbol: ts.Symbol) => ts.Symbol,
) => {
  const readFunctions = new Set<ts.Node>();
  const flows = new Map<ts.Symbol, Set<ts.Symbol>>();
  const lookups = new Map<ts.Symbol, Lookup[]>();
  const getLocals = (node: ts.Expression) =>
    getSources(node).flatMap((source) => {
      const symbol = getSymbol(source);
      return symbol?.valueDeclaration !== undefined && isInFunction(symbol.valueDeclaration)
        ? [symbol]
        : [];
    });
  const connect = (sources: readonly ts.Symbol[], name: ts.BindingName) => {
    if (sources.length === 0) return;
    const targets = getBoundNames(name).flatMap((bound) => getSymbol(bound) ?? []);
    for (const source of sources) {
      const known = flows.get(source) ?? new Set();
      for (const target of targets) known.add(target);
      flows.set(source, known);
    }
  };
  const findFunction = (called: ts.Expression): ts.SignatureDeclaration | undefined => {
    const seen = new Set<ts.Node>();
    let node = skipCasts(called);
    while (!seen.has(node)) {
      seen.add(node);
      const found = getAnyFunction(node);
      if (found !== undefined) return found;
      const name = ts.isPropertyAccessExpression(node) ? node.name : node;
      const symbol = ts.isMemberName(name) ? getSymbol(name) : undefined;
      const declarations = symbol === undefined ? [] : (getAliased(symbol).declarations ?? []);
      for (const declaration of declarations) {
        if (
          (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) &&
          declaration.body !== undefined
        ) {
          return declaration;
        }
      }
      const value = declarations.flatMap((declaration) => getAssigned(declaration) ?? []).at(0);
      if (value === undefined) return undefined;
      node = skipCasts(value);
    }
    return undefined;
  };
  const readCall = (node: ts.CallExpression) => {
    const passed = node.arguments.map((argument) =>
      getLocals(ts.isSpreadElement(argument) ? argument.expression : argument),
    );
    const called = passed.some((sources) => sources.length > 0)
      ? findFunction(node.expression)
      : undefined;
    const parameters = called === undefined ? [] : getPassedParameters(called);
    for (const [index, sources] of passed.entries()) {
      const last = parameters.at(-1);
      const taken = parameters.at(index) ?? (last?.dotDotDotToken === undefined ? undefined : last);
      if (taken !== undefined) connect(sources, taken.name);
    }
    const callee = skipCasts(node.expression);
    const receivers = ts.isPropertyAccessExpression(callee) ? getLocals(callee.expression) : [];
    for (const argument of receivers.length === 0 ? [] : node.arguments) {
      const callback = findFunction(argument);
      for (const taken of callback === undefined ? [] : getPassedParameters(callback)) {
        connect(receivers, taken.name);
      }
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) {
      if (readFunctions.has(node)) return;
      readFunctions.add(node);
    }
    for (const lookup of readLookups(node)) {
      for (const symbol of getLocals(lookup.value)) {
        lookups.set(symbol, [...(lookups.get(symbol) ?? []), lookup]);
      }
    }
    if (ts.isCallExpression(node)) readCall(node);
    if (
      (ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
      node.initializer !== undefined
    ) {
      connect(getLocals(node.initializer), node.name);
    }
    if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
      for (const declaration of node.initializer.declarations) {
        connect(getLocals(node.expression), declaration.name);
      }
    }
    if (ts.isBinaryExpression(node) && ASSIGNMENTS.has(node.operatorToken.kind)) {
      const target = skipCasts(node.left);
      if (ts.isIdentifier(target)) connect(getLocals(node.right), target);
    }
    ts.forEachChild(node, visit);
  };
  return (parameter: ts.ParameterDeclaration): Lookup[] => {
    const reached = new Set(getBoundNames(parameter.name).flatMap((name) => getSymbol(name) ?? []));
    const found: Lookup[] = [];
    for (const symbol of reached) {
      const scope = ts.findAncestor(symbol.valueDeclaration, ts.isFunctionLike);
      if (scope !== undefined) visit(scope);
      found.push(...(lookups.get(symbol) ?? []));
      for (const target of flows.get(symbol) ?? []) reached.add(target);
    }
    return found;
  };
};

export const getMissedNote = (missed: readonly MissedLookups[]) => {
  const named = missed
    .slice(0, MOST_NAMED)
    .map((lookups) => `${lookups.name} (${lookups.collections.join(", ")})`);
  const others = missed.length - named.length;
  return `tla-ts may miss what these functions do with a value that the program holds in a collection or a variable: ${BOTH_FORMAT.format(others === 0 ? named : [...named, `${others} more`])}`;
};
