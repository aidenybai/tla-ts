import ts from "@typescript/typescript6";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { getUse, skipCasts } from "../context";
import { isLibraryNode } from "./class-members";

export const HELPER_PREFIX = "$tla";

const LOADING_NAMES = new Set(["eval", "getBuiltinModule", "require"]);

const PROTOTYPE_NAMES = new Set(["__proto__", "constructor", "getPrototypeOf", "setPrototypeOf"]);

export const getWrittenTarget = (node: ts.Node) => {
  if (ts.isDeleteExpression(node)) return node.expression;
  if (isUpdate(node)) return node.operand;
  return isAssignment(node) ? node.left : undefined;
};

const isHelper = (node: ts.Node) =>
  (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
  node.name !== undefined &&
  ts.isIdentifier(node.name) &&
  node.name.text.startsWith(HELPER_PREFIX);

const isConst = (declaration: ts.Declaration): declaration is ts.VariableDeclaration =>
  ts.isVariableDeclaration(declaration) &&
  (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;

const PRIMITIVE_OPERATORS = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
]);

const isPrimitiveValue = (checker: ts.TypeChecker, value: ts.Expression): boolean => {
  const node = skipCasts(value);
  if (ts.isIdentifier(node)) {
    const declaration = getValueSymbol(checker, node)?.valueDeclaration;
    return (
      declaration !== undefined &&
      isConst(declaration) &&
      declaration.initializer !== undefined &&
      declaration.getSourceFile() === node.getSourceFile() &&
      declaration.pos < node.pos &&
      isPrimitiveValue(checker, declaration.initializer)
    );
  }
  return (
    (ts.isLiteralExpression(node) && !ts.isRegularExpressionLiteral(node)) ||
    ts.isTemplateExpression(node) ||
    ts.isPrefixUnaryExpression(node) ||
    (ts.isBinaryExpression(node) && PRIMITIVE_OPERATORS.has(node.operatorToken.kind)) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  );
};

const isPlainObject = (checker: ts.TypeChecker, value: ts.Expression) => {
  const node = skipCasts(value);
  return (
    ts.isObjectLiteralExpression(node) &&
    node.properties.every(
      (property) =>
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text !== "__proto__" &&
        isPrimitiveValue(checker, property.initializer),
    )
  );
};

const isLibraryFreeze = (checker: ts.TypeChecker, node: ts.Node) =>
  ts.isPropertyAccessExpression(node) &&
  ts.isCallExpression(node.parent) &&
  node.parent.expression === node &&
  node.name.text === "freeze" &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === "Object" &&
  checker.getSymbolAtLocation(node.expression)?.declarations?.every(isLibraryNode) === true;

const isFrozenLiteral = (checker: ts.TypeChecker, value: ts.Expression) => {
  const node = skipCasts(value);
  return (
    ts.isCallExpression(node) &&
    isLibraryFreeze(checker, node.expression) &&
    node.arguments.length === 1 &&
    isPlainObject(checker, node.arguments[0])
  );
};

const isWrittenInPattern = (node: ts.Node): boolean => {
  const use = getUse(node);
  const parent = use.parent;
  if (getWrittenTarget(parent) === use) return true;
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
    return parent.initializer === use;
  }
  return (
    (ts.isArrayLiteralExpression(parent) ||
      ts.isObjectLiteralExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isSpreadElement(parent) ||
      ts.isSpreadAssignment(parent)) &&
    isWrittenInPattern(parent)
  );
};

const getNameUse = (node: ts.Identifier) =>
  getUse(
    ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node,
  );

const isFieldRead = (node: ts.Identifier) => {
  const use = getNameUse(node);
  const access = use.parent;
  if (ts.isVariableDeclaration(access)) {
    return access.initializer === use && ts.isObjectBindingPattern(access.name);
  }
  if (!ts.isPropertyAccessExpression(access)) return false;
  const field = getUse(access);
  return (
    access.expression === use &&
    !(ts.isCallExpression(field.parent) && field.parent.expression === field) &&
    !ts.isTaggedTemplateExpression(field.parent) &&
    !isWrittenInPattern(access)
  );
};

const isDeclared = (node: ts.Identifier) =>
  ("name" in node.parent &&
    node.parent.name === node &&
    !ts.isPropertyAccessExpression(node.parent) &&
    !ts.isShorthandPropertyAssignment(node.parent)) ||
  ts.isImportSpecifier(node.parent) ||
  ts.isExportSpecifier(node.parent) ||
  ts.isImportClause(node.parent) ||
  ts.isExportAssignment(node.parent);

const isClassRead = (node: ts.Identifier) => {
  const use = getNameUse(node);
  const parent = use.parent;
  if (ts.isNewExpression(parent)) return parent.expression === use;
  if (ts.isExpressionWithTypeArguments(parent)) return true;
  if (ts.isBinaryExpression(parent)) {
    return parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === use;
  }
  if (!ts.isPropertyAccessExpression(parent) || parent.expression !== use) return false;
  if (parent.name.text !== "prototype") return !isWrittenInPattern(parent);
  const prototype = getUse(parent);
  const member = prototype.parent;
  return (
    ts.isPropertyAccessExpression(member) &&
    member.expression === prototype &&
    !isWrittenInPattern(member)
  );
};

const getKey = (node: ts.Expression) => {
  const key = skipCasts(node);
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : undefined;
};

const getNamed = (value: ts.Expression) => {
  const node = skipCasts(value);
  return ts.isPropertyAccessExpression(node) ? node.name : node;
};

const isSymbolKey = (node: ts.Expression) =>
  ts.isPropertyAccessExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === "Symbol";

const findMemberWrite = (
  member: ts.ClassElement,
  writtenNames: ReadonlyMap<string, ts.Node>,
): ts.Node | undefined => {
  const name = member.name;
  if (name === undefined || ts.isPropertyDeclaration(member)) return undefined;
  if (!ts.isComputedPropertyName(name)) return writtenNames.get(name.text);
  const key = getKey(name.expression);
  if (key !== undefined) return writtenNames.get(key);
  return isSymbolKey(name.expression) ? undefined : [...writtenNames.values()][0];
};

/** The code that may change an object or a class, and what to do about it. */
export interface Change {
  node: ts.Node;
  text: string;
}

interface ObjectCheck {
  isFixed: boolean;
  /** The code that keeps a constant of plain values from being fixed. */
  change: Change | undefined;
}

const addFirst = <Key>(nodes: Map<Key, ts.Node>, key: Key, node: ts.Node) => {
  if (!nodes.has(key)) nodes.set(key, node);
};

/** Finds the code of a program that may change its constant objects and its classes. */
export const createConstants = (
  checker: ts.TypeChecker,
  files: readonly ts.SourceFile[],
  isFrozen: (declaration: ts.VariableDeclaration) => boolean,
) => {
  const escaped = new Map<ts.Symbol, ts.Node>();
  const changed = new Map<ts.Symbol, ts.Node>();
  const writtenNames = new Map<string, ts.Node>();
  let moduleLoad: ts.Node | undefined;
  let prototypeRead: ts.Node | undefined;
  let elementWrite: ts.Node | undefined;
  let freezeName: ts.Node | undefined;

  const isOwnLiteral = (value: ts.Expression) => {
    const node = skipCasts(value);
    const declaration = ts.isIdentifier(node)
      ? getValueSymbol(checker, node)?.valueDeclaration
      : undefined;
    if (declaration === undefined || !isConst(declaration)) return false;
    const initializer = declaration.initializer && skipCasts(declaration.initializer);
    return (
      initializer !== undefined &&
      (ts.isArrayLiteralExpression(initializer) || ts.isObjectLiteralExpression(initializer))
    );
  };

  const isClassPrototype = (node: ts.Node) =>
    ts.isPropertyAccessExpression(node.parent) &&
    node.parent.name === node &&
    getValueSymbol(checker, getNamed(node.parent.expression))?.declarations?.some(
      ts.isClassLike,
    ) === true;

  const visitWrite = (node: ts.PropertyAccessExpression | ts.ElementAccessExpression) => {
    if (isOwnLiteral(node.expression)) return;
    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : getKey(node.argumentExpression);
    if (name === undefined) elementWrite ??= node;
    else addFirst(writtenNames, name, node);
  };

  const visitText = (node: ts.Identifier | ts.StringLiteralLike) => {
    if (PROTOTYPE_NAMES.has(node.text)) prototypeRead ??= node;
    if (node.text === "prototype" && !isClassPrototype(node)) prototypeRead ??= node;
    if (node.text === "freeze" && !isLibraryFreeze(checker, node.parent)) freezeName ??= node;
    if (ts.isIdentifier(node) && LOADING_NAMES.has(node.text)) moduleLoad ??= node;
    if (/^(?:node:)?module$/.test(node.text) && ts.isImportDeclaration(node.parent)) {
      moduleLoad ??= node;
    }
  };

  const visitName = (node: ts.Identifier) => {
    if (isDeclared(node)) return;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined) return;
    if (!isFieldRead(node)) addFirst(escaped, symbol, node);
    if (!isClassRead(node)) addFirst(changed, symbol, node);
    if (
      symbol.declarations?.some(ts.isSourceFile) === true &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node)
    ) {
      moduleLoad ??= node;
    }
  };

  const visit = (node: ts.Node) => {
    if ((ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) || isHelper(node)) return;
    if (node.kind === ts.SyntaxKind.ImportKeyword) moduleLoad ??= node;
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) visitText(node);
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      isWrittenInPattern(node)
    ) {
      visitWrite(node);
    }
    if (ts.isIdentifier(node)) visitName(node);
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);

  const isPlain = (declaration: ts.Declaration): declaration is ts.VariableDeclaration =>
    isConst(declaration) &&
    declaration.initializer !== undefined &&
    isPlainObject(checker, declaration.initializer);

  return {
    checkObject: (declaration: ts.Declaration): ObjectCheck => {
      const name = ts.getNameOfDeclaration(declaration)?.getText() ?? "the object";
      const isFrozenHere =
        isConst(declaration) &&
        declaration.initializer !== undefined &&
        isFrozenLiteral(checker, declaration.initializer);
      if (!isFrozenHere && !isPlain(declaration)) return { isFixed: false, change: undefined };
      if (prototypeRead !== undefined) {
        return {
          isFixed: false,
          change: { node: prototypeRead, text: `this may change what ${name} inherits` },
        };
      }
      if (isFrozenHere) {
        if (freezeName !== undefined) {
          return {
            isFixed: false,
            change: {
              node: freezeName,
              text: `this may replace Object.freeze, so ${name} may not be frozen`,
            },
          };
        }
        return { isFixed: isFrozen(declaration), change: undefined };
      }
      const symbol = checker.getSymbolAtLocation(declaration.name);
      const node = moduleLoad ?? (symbol === undefined ? declaration : escaped.get(symbol));
      return {
        isFixed: node === undefined,
        change: node && {
          node,
          text: `this may write ${name}. If nothing writes ${name}, declare it with Object.freeze`,
        },
      };
    },
    findClassChange: (declaration: ts.ClassLikeDeclaration): Change | undefined => {
      const name = declaration.name?.text ?? "the class";
      const symbol =
        declaration.name === undefined ? undefined : checker.getSymbolAtLocation(declaration.name);
      const use = symbol && changed.get(symbol);
      if (use !== undefined) {
        return {
          node: use,
          text: `this uses the class ${name} as a value, so it may change ${name}. Use it only as new ${name}(), extends ${name}, instanceof ${name} or ${name}.member`,
        };
      }
      if (elementWrite !== undefined) {
        return {
          node: elementWrite,
          text: `this writes a key that isn't known, so it may replace a method of ${name}. Write to a const that is declared with an array or object literal, or use a literal key`,
        };
      }
      for (const member of declaration.members) {
        const write = findMemberWrite(member, writtenNames);
        if (write !== undefined) {
          return {
            node: write,
            text: `this may replace ${name}.${member.name?.getText() ?? ""}. Rename the property that it writes, or the method`,
          };
        }
      }
      const node = prototypeRead ?? moduleLoad;
      return (
        node && {
          node,
          text: `this may change the class ${name}. Remove it, or put the claims in a separate file`,
        }
      );
    },
  };
};

export type Constants = ReturnType<typeof createConstants>;
