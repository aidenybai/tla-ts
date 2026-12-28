import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { skipCasts } from "../typescript/context";
import { isPrimitiveType } from "../typescript/proof-domains";
import { isObjectType } from "./domains";

type FunctionNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

export interface ModuleFunction {
  symbol: ts.Symbol;
  name: string;
  node: FunctionNode;
  isExported: boolean;
  isWriting: boolean;
}

export interface Subject {
  state: readonly ts.VariableDeclaration[];
  isMutatingObjects: boolean;
  functions: ReadonlyMap<ts.Symbol, ModuleFunction>;
  names: readonly string[];
}

export const getValueSymbol = (checker: ts.TypeChecker, node: ts.Node) => {
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
  return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
    ? checker.getAliasedSymbol(symbol)
    : symbol;
};

export const isAssignment = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) &&
  node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
  node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

export const isUpdate = (
  node: ts.Node,
): node is ts.PrefixUnaryExpression | ts.PostfixUnaryExpression =>
  (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
  (node.operator === ts.SyntaxKind.PlusPlusToken ||
    node.operator === ts.SyntaxKind.MinusMinusToken);

interface PushCall extends ts.CallExpression {
  expression: ts.PropertyAccessExpression;
}

export const isPush = (node: ts.Node): node is PushCall =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === "push";

export const UNFOLLOWED_CHANGE =
  "tla-ts follows the functions that a module declares by name, and this code can change the state too: move the change into a function of its own";

const READING_METHODS = new Set([
  "at",
  "concat",
  "entries",
  "every",
  "filter",
  "find",
  "findIndex",
  "flat",
  "flatMap",
  "forEach",
  "includes",
  "indexOf",
  "join",
  "keys",
  "lastIndexOf",
  "map",
  "reduce",
  "slice",
  "some",
  "toString",
  "values",
]);

const READING_FUNCTIONS = new Set([
  "JSON.stringify",
  "Object.entries",
  "Object.keys",
  "Object.values",
]);

interface CodeUses {
  node: ts.Node;
  writes: ReadonlySet<ts.Symbol>;
  shares: ReadonlySet<ts.Symbol>;
  callees: ReadonlySet<ts.Symbol>;
}

const isAccess = (
  node: ts.Node,
): node is ts.PropertyAccessExpression | ts.ElementAccessExpression =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

export const getRoot = (outer: ts.Expression): ts.Expression => {
  const node = skipCasts(outer);
  return isAccess(node) ? getRoot(node.expression) : node;
};

const getPatternTargets = (outer: ts.Expression): ts.Expression[] => {
  const node = skipCasts(outer);
  if (ts.isBinaryExpression(node)) return getPatternTargets(node.left);
  if (ts.isSpreadElement(node)) return getPatternTargets(node.expression);
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(getPatternTargets);
  if (!ts.isObjectLiteralExpression(node)) return ts.isOmittedExpression(node) ? [] : [node];
  return node.properties.flatMap((property) =>
    ts.isShorthandPropertyAssignment(property)
      ? [property.name]
      : ts.isPropertyAssignment(property)
        ? getPatternTargets(property.initializer)
        : ts.isSpreadAssignment(property)
          ? getPatternTargets(property.expression)
          : [],
  );
};

export const getWrittenTargets = (node: ts.Node): ts.Expression[] => {
  if (isAssignment(node)) return getPatternTargets(node.left);
  if (isUpdate(node)) return [skipCasts(node.operand)];
  if (ts.isDeleteExpression(node)) return [skipCasts(node.expression)];
  if (isPush(node)) return [skipCasts(node.expression.expression)];
  return (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
    !ts.isVariableDeclarationList(node.initializer)
    ? getPatternTargets(node.initializer)
    : [];
};

export const getFunctionNode = (node: ts.Expression | undefined) =>
  node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
    ? node
    : undefined;

const getUseEnd = (node: ts.Node): ts.Node => {
  const parent = node.parent;
  return (isAccess(parent) && parent.expression === node) ||
    ts.isParenthesizedExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isSatisfiesExpression(parent) ||
    ts.isTypeAssertionExpression(parent)
    ? getUseEnd(parent)
    : node;
};

export const createUseReader = (
  checker: ts.TypeChecker,
  values: ReadonlySet<ts.Symbol>,
  functions: ReadonlySet<ts.Symbol>,
) => {
  const isPrimitive = (type: ts.Type) => isPrimitiveType(checker.getNonNullableType(type));

  const isFlat = (type: ts.Type) =>
    checker.isArrayLikeType(type)
      ? isPrimitive(getPresent(checker.getIndexTypeOfType(type, ts.IndexKind.Number)))
      : [
          ...type.getProperties().map((property) => checker.getTypeOfSymbol(property)),
          ...checker.getIndexInfosOfType(type).map((info) => info.type),
        ].every(isPrimitive);

  const isFlatNode = (node: ts.Node) => isFlat(checker.getTypeAtLocation(node));

  const isLibraryNode = (node: ts.Node) =>
    checker
      .getSymbolAtLocation(node)
      ?.declarations?.every((declaration) => declaration.getSourceFile().isDeclarationFile) ===
    true;

  const isReadingCall = (node: ts.CallExpression) =>
    READING_FUNCTIONS.has(node.expression.getText()) &&
    ts.isPropertyAccessExpression(node.expression) &&
    isLibraryNode(node.expression.expression);

  const isRead = (identifier: ts.Identifier) => {
    const end = getUseEnd(identifier);
    const parent = end.parent;
    if (isPrimitive(checker.getTypeAtLocation(end))) return true;
    if (isAssignment(parent)) return parent.left === end;
    if (ts.isDeleteExpression(parent) || isPush(parent)) {
      return !ts.isCallExpression(parent) || parent.expression === end;
    }
    if (ts.isCallExpression(parent) && parent.expression === end) {
      return (
        ts.isPropertyAccessExpression(end) &&
        READING_METHODS.has(end.name.text) &&
        isFlatNode(end.expression)
      );
    }
    return (
      (ts.isSpreadElement(parent) ||
        ts.isSpreadAssignment(parent) ||
        (ts.isForOfStatement(parent) && parent.expression === end) ||
        (ts.isVariableDeclaration(parent) && !ts.isIdentifier(parent.name)) ||
        (ts.isCallExpression(parent) && isReadingCall(parent))) &&
      isFlatNode(end)
    );
  };

  const isMutatingCall = (node: ts.CallExpression | ts.NewExpression) => {
    const callee = getValueSymbol(checker, node.expression);
    if (callee !== undefined && functions.has(callee)) return false;
    if (ts.isCallExpression(node) && isReadingCall(node)) return false;
    const isPassingObject = (node.arguments ?? []).some((argument) => {
      const type = checker.getTypeAtLocation(argument);
      return !isPrimitive(type) && type.getCallSignatures().length === 0;
    });
    const target = skipCasts(node.expression);
    return (
      isPassingObject ||
      (isAccess(target) &&
        isObjectType(checker.getTypeAtLocation(target.expression)) &&
        !isLibraryNode(target.expression) &&
        !(ts.isPropertyAccessExpression(target) && READING_METHODS.has(target.name.text)))
    );
  };

  const isMutation = (node: ts.Node) =>
    ts.isCallExpression(node) || ts.isNewExpression(node)
      ? isPush(node) || isMutatingCall(node)
      : getWrittenTargets(node).some(
          (target) =>
            isAccess(target) &&
            !(
              target.expression.kind === ts.SyntaxKind.ThisKeyword &&
              ts.findAncestor(target, ts.isClassLike) !== undefined
            ),
        );

  const readUses = (code: ts.Node) => {
    const writes = new Set<ts.Symbol>();
    const shares = new Set<ts.Symbol>();
    const callees = new Set<ts.Symbol>();
    let isMutating = false;
    const visit = (node: ts.Node) => {
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
      if (isMutation(node)) isMutating = true;
      for (const target of getWrittenTargets(node)) {
        const root = getRoot(target);
        if (ts.isIdentifier(root)) writes.add(getPresent(getValueSymbol(checker, root)));
      }
      if (ts.isIdentifier(node)) {
        const used = getValueSymbol(checker, node);
        if (used !== undefined && functions.has(used)) callees.add(used);
        if (used !== undefined && values.has(used) && !isRead(node)) shares.add(used);
      }
      ts.forEachChild(node, visit);
    };
    visit(code);
    return { uses: { node: code, writes, shares, callees } satisfies CodeUses, isMutating };
  };

  return readUses;
};

export const readSubject = (subjectFile: ts.SourceFile, checker: ts.TypeChecker): Subject => {
  const exported = new Set(
    checker
      .getExportsOfModule(getPresent(checker.getSymbolAtLocation(subjectFile)))
      .map((symbol) =>
        (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol),
      ),
  );
  const getSymbol = (node: ts.Node) => getPresent(getValueSymbol(checker, node));
  const functions = new Map<ts.Symbol, Omit<ModuleFunction, "isWriting">>();
  const values = new Map<ts.Symbol, ts.VariableDeclaration>();
  const classes: ts.ClassDeclaration[] = [];
  const addFunction = (name: ts.Identifier, node: ModuleFunction["node"]) => {
    const symbol = getSymbol(name);
    functions.set(symbol, { symbol, name: name.text, node, isExported: exported.has(symbol) });
  };
  for (const statement of subjectFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      if (statement.body !== undefined) addFunction(statement.name, statement);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) {
          throw new TlaTypeScriptError(
            "tla-ts reads a module's variables as one name with an initial value each",
            declaration,
          );
        }
        const node = getFunctionNode(declaration.initializer);
        if (node === undefined) values.set(getSymbol(declaration.name), declaration);
        else addFunction(declaration.name, node);
      }
      continue;
    }
    if (ts.isClassDeclaration(statement)) {
      classes.push(statement);
      continue;
    }
    if (
      !ts.isImportDeclaration(statement) &&
      !ts.isExportDeclaration(statement) &&
      !ts.isTypeAliasDeclaration(statement) &&
      !ts.isInterfaceDeclaration(statement) &&
      !ts.isEmptyStatement(statement)
    ) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a module that runs statements when it loads",
        statement,
      );
    }
  }
  const readUses = createUseReader(checker, new Set(values.keys()), new Set(functions.keys()));
  const functionCode = new Map(
    Array.from(functions, (entry) => [entry[0], readUses(entry[1].node)]),
  );
  const otherCode = [
    ...Array.from(values.values(), (declaration) => getPresent(declaration.initializer)),
    ...classes,
  ].map(readUses);
  const code = [...functionCode.values(), ...otherCode];
  const isMutatingObjects = code.some((part) => part.isMutating);
  const written = new Set(
    code.flatMap((part) => [...part.uses.writes, ...(isMutatingObjects ? part.uses.shares : [])]),
  );
  for (const [symbol, moduleFunction] of functions) {
    if (written.has(symbol)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a call of ${moduleFunction.name}, which the module assigns again`,
        moduleFunction.node,
      );
    }
  }
  const state = new Map(
    [...values].filter(
      (entry) =>
        (ts.getCombinedNodeFlags(entry[1]) & ts.NodeFlags.Const) === 0 || written.has(entry[0]),
    ),
  );
  for (const [symbol, declaration] of state) {
    if (!exported.has(symbol)) {
      throw new TlaTypeScriptError(
        `Export ${declaration.name.getText()}: it is state, and a contract can only describe the state that the module exports`,
        declaration,
      );
    }
  }
  const isWriting = (uses: CodeUses, seen: Set<ts.Symbol>): boolean =>
    [...uses.writes].some((symbol) => state.has(symbol)) ||
    (isMutatingObjects && uses.shares.size > 0) ||
    [...uses.callees].some((callee) => {
      if (seen.has(callee)) return false;
      seen.add(callee);
      return isWriting(getPresent(functionCode.get(callee)).uses, seen);
    });
  for (const part of otherCode) {
    if (isWriting(part.uses, new Set())) {
      throw new TlaTypeScriptError(UNFOLLOWED_CHANGE, part.uses.node);
    }
  }
  return {
    state: [...state.values()],
    isMutatingObjects,
    names: [],
    functions: new Map(
      Array.from(functions, (entry) => [
        entry[0],
        {
          ...entry[1],
          isWriting: isWriting(getPresent(functionCode.get(entry[0])).uses, new Set([entry[0]])),
        },
      ]),
    ),
  };
};
