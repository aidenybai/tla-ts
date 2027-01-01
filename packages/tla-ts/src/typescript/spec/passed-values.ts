import ts from "@typescript/typescript6";
import { getAnyFunction, getBoundNames, getPassedParameters, skipCasts } from "../context";
import { type Lookup, readLookups } from "./guards";
import { nameSome } from "./skipped-members";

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

const COLLECTIONS = new Set(["Map", "Set", "WeakMap", "WeakSet"]);

const READS = new Set(["delete", "get", "has", "includes", "length", "size"]);

export interface MissedLookups {
  name: string;
  collections: readonly string[];
}

const getSources = (node: ts.Expression): (ts.Identifier | ts.PropertyAccessExpression)[] => {
  const value = skipCasts(node);
  if (ts.isIdentifier(value)) return [value];
  if (ts.isPropertyAccessExpression(value)) return [value, ...getSources(value.expression)];
  if (ts.isElementAccessExpression(value)) return getSources(value.expression);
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

const getHolder = (node: ts.Expression): ts.Expression => {
  let value = skipCasts(node);
  while (ts.isPropertyAccessExpression(value)) value = skipCasts(value.expression);
  return value;
};

export const createPassedLookups = (
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  getAliased: (symbol: ts.Symbol) => ts.Symbol,
) => {
  const readScopes = new Set<ts.Node>();
  const flows = new Map<ts.Declaration, Set<ts.Declaration>>();
  const lookups = new Map<ts.Declaration, Lookup[]>();
  const getDeclaration = (node: ts.Node) => {
    const symbol = getSymbol(node);
    return symbol?.valueDeclaration ?? symbol?.declarations?.at(0);
  };
  const isFileVariable = (node: ts.Expression) => {
    const declaration = getDeclaration(node);
    return (
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      !isInFunction(declaration) &&
      !declaration.getSourceFile().isDeclarationFile
    );
  };
  const getFollowed = (node: ts.Expression) =>
    getSources(node).flatMap((source) => {
      if (isFileVariable(getHolder(source))) {
        return getDeclaration(ts.isIdentifier(source) ? source : source.name) ?? [];
      }
      const declaration = ts.isIdentifier(source) ? getDeclaration(source) : undefined;
      return declaration !== undefined && isInFunction(declaration) ? [declaration] : [];
    });
  const isEmptyCollection = (node: ts.Expression) => {
    if (!ts.isNewExpression(node)) {
      return ts.isArrayLiteralExpression(node) && node.elements.length === 0;
    }
    const constructed = getSymbol(node.expression);
    return (
      constructed !== undefined &&
      COLLECTIONS.has(constructed.name) &&
      (constructed.declarations ?? []).every(
        (declaration) => declaration.getSourceFile().isDeclarationFile,
      ) &&
      (node.arguments ?? []).length === 0
    );
  };
  const isNeverFilled = (collection: ts.Expression) => {
    const declaration = ts.isIdentifier(collection) ? getDeclaration(collection) : undefined;
    if (
      !ts.isIdentifier(collection) ||
      declaration === undefined ||
      !ts.isVariableDeclaration(declaration) ||
      declaration.initializer === undefined ||
      !isEmptyCollection(skipCasts(declaration.initializer)) ||
      (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0
    ) {
      return false;
    }
    const isUsed = (node: ts.Node): boolean =>
      ts.isIdentifier(node) && node !== declaration.name && node.text === collection.text
        ? !ts.isPropertyAccessExpression(node.parent) || !READS.has(node.parent.name.text)
        : (ts.forEachChild(node, (child) => isUsed(child) || undefined) ?? false);
    return !isUsed(declaration.getSourceFile());
  };
  const connect = (sources: readonly ts.Declaration[], targets: readonly ts.Declaration[]) => {
    if (sources.length === 0) return;
    for (const source of sources) {
      const known = flows.get(source) ?? new Set();
      for (const target of targets) known.add(target);
      flows.set(source, known);
    }
  };
  const getBound = (name: ts.BindingName) =>
    getBoundNames(name).flatMap((bound) => getDeclaration(bound) ?? []);
  const findFunction = (called: ts.Expression): ts.SignatureDeclaration | undefined => {
    const seen = new Set<ts.Node>();
    let node: ts.Node = skipCasts(called);
    while (!seen.has(node)) {
      seen.add(node);
      const found = getAnyFunction(node);
      if (found !== undefined) return found;
      if (ts.isClassLike(node)) {
        for (const member of node.members) {
          if (ts.isConstructorDeclaration(member) && member.body !== undefined) return member;
        }
        const base = node.heritageClauses?.find(
          (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
        )?.types[0].expression;
        if (base === undefined) return undefined;
        node = skipCasts(base);
        continue;
      }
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
      const value =
        declarations.find(ts.isClassDeclaration) ??
        declarations.flatMap((declaration) => getAssigned(declaration) ?? []).at(0);
      if (value === undefined) return undefined;
      node = ts.isExpression(value) ? skipCasts(value) : value;
    }
    return undefined;
  };
  const readCall = (node: ts.CallExpression | ts.NewExpression) => {
    const given = node.arguments ?? [];
    const passed = given.map((argument) =>
      getFollowed(ts.isSpreadElement(argument) ? argument.expression : argument),
    );
    const called = passed.some((sources) => sources.length > 0)
      ? findFunction(node.expression)
      : undefined;
    const parameters = called === undefined ? [] : getPassedParameters(called);
    for (const [index, sources] of passed.entries()) {
      const last = parameters.at(-1);
      const taken = parameters.at(index) ?? (last?.dotDotDotToken === undefined ? undefined : last);
      if (taken !== undefined) connect(sources, getBound(taken.name));
    }
    const callee = skipCasts(node.expression);
    const receivers = ts.isPropertyAccessExpression(callee) ? getFollowed(callee.expression) : [];
    for (const argument of receivers.length === 0 ? [] : given) {
      const callback = findFunction(argument);
      for (const taken of callback === undefined ? [] : getPassedParameters(callback)) {
        connect(receivers, getBound(taken.name));
      }
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) || ts.isSourceFile(node)) {
      if (readScopes.has(node)) return;
      readScopes.add(node);
    }
    for (const lookup of readLookups(node)) {
      for (const declaration of getFollowed(lookup.value)) {
        lookups.set(declaration, [...(lookups.get(declaration) ?? []), lookup]);
      }
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) readCall(node);
    if (
      (ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
      node.initializer !== undefined
    ) {
      connect(getFollowed(node.initializer), getBound(node.name));
    }
    if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
      for (const declaration of node.initializer.declarations) {
        connect(getFollowed(node.expression), getBound(declaration.name));
      }
    }
    if (ts.isBinaryExpression(node) && ASSIGNMENTS.has(node.operatorToken.kind)) {
      const target = skipCasts(node.left);
      const sources = getFollowed(node.right);
      const isStored = isFileVariable(getHolder(target));
      const name = isStored && ts.isPropertyAccessExpression(target) ? target.name : target;
      const declaration = ts.isMemberName(name) ? getDeclaration(name) : undefined;
      if (declaration !== undefined) connect(sources, [declaration]);
      if (isStored && sources.length > 0) visit(node.getSourceFile());
    }
    ts.forEachChild(node, visit);
  };
  return (parameter: ts.ParameterDeclaration): Lookup[] => {
    const reached = new Set(getBound(parameter.name));
    const found: Lookup[] = [];
    for (const declaration of reached) {
      const scope = ts.findAncestor(declaration, ts.isFunctionLike);
      if (scope !== undefined) visit(scope);
      found.push(...(lookups.get(declaration) ?? []));
      for (const target of flows.get(declaration) ?? []) reached.add(target);
    }
    return found.filter((lookup) => !isNeverFilled(lookup.collection));
  };
};

export const getMissedNote = (missed: readonly MissedLookups[]) =>
  `tla-ts may miss what these functions do with a value that the program holds in a collection or a variable: ${nameSome(missed.map((lookups) => `${lookups.name} (${lookups.collections.join(", ")})`))}`;
