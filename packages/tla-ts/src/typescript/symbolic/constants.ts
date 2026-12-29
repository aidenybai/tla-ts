import ts from "@typescript/typescript6";
import { HELPER_PREFIX } from "../../contracts/lowered-tags";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { getUse, hasModifier, skipCasts } from "../context";
import { isLibraryNode } from "./class-members";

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

const WRITING_NAMES = new Set(["Object", "Reflect", "apply", "bind", "call"]);

export const isObjectWrite = (node: ts.Node) => {
  const target = getWrittenTarget(node);
  return (
    (target !== undefined && !ts.isIdentifier(target)) ||
    ((ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)) ||
    (ts.isIdentifier(node) && WRITING_NAMES.has(node.text))
  );
};

const isOwnField = (target: ts.Expression) => {
  if (
    !ts.isPropertyAccessExpression(target) ||
    target.expression.kind !== ts.SyntaxKind.ThisKeyword
  ) {
    return false;
  }
  const owner = ts.findAncestor(
    target,
    (outer) =>
      ts.isPropertyDeclaration(outer) || (ts.isFunctionLike(outer) && !ts.isArrowFunction(outer)),
  );
  return owner !== undefined && ts.isClassLike(owner.parent);
};

const isPackageImport = (node: ts.Node) =>
  ts.isImportDeclaration(node) &&
  ts.isStringLiteral(node.moduleSpecifier) &&
  node.moduleSpecifier.text !== "tla" &&
  !node.moduleSpecifier.text.startsWith(".");

const isWritingObjects = (node: ts.Node): boolean => {
  if (ts.isTypeNode(node) || isHelper(node)) return false;
  const target = getWrittenTarget(node);
  return (
    (isObjectWrite(node) && (target === undefined || !isOwnField(target))) ||
    isPackageImport(node) ||
    ts.forEachChild(node, isWritingObjects) === true
  );
};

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

const getPlainObject = (checker: ts.TypeChecker, value: ts.Expression) => {
  const node = skipCasts(value);
  return ts.isObjectLiteralExpression(node) &&
    node.properties.every(
      (property) =>
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text !== "__proto__" &&
        isPrimitiveValue(checker, property.initializer),
    )
    ? node
    : undefined;
};

const isBareLiteral = (declaration: ts.VariableDeclaration) =>
  declaration.initializer !== undefined && ts.isObjectLiteralExpression(declaration.initializer);

const isLibraryFreeze = (checker: ts.TypeChecker, node: ts.Node) =>
  ts.isPropertyAccessExpression(node) &&
  node.name.text === "freeze" &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === "Object" &&
  checker.getSymbolAtLocation(node.expression)?.declarations?.every(isLibraryNode) === true;

const getFrozenObject = (checker: ts.TypeChecker, value: ts.Expression) => {
  const node = skipCasts(value);
  return ts.isCallExpression(node) &&
    isLibraryFreeze(checker, node.expression) &&
    node.arguments.length === 1
    ? getPlainObject(checker, node.arguments[0])
    : undefined;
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

const isCompared = (node: ts.Identifier) => {
  const parent = getNameUse(node).parent;
  return (
    ts.isCaseClause(parent) ||
    ts.isSwitchStatement(parent) ||
    (ts.isBinaryExpression(parent) &&
      (parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        parent.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken))
  );
};

const isComparedWithResult = (node: ts.Identifier) => {
  const parent = getNameUse(node).parent;
  return (
    ts.isBinaryExpression(parent) &&
    [parent.left, parent.right].some((side) => side.getText() === "exit.value")
  );
};

const isDeclared = (node: ts.Identifier) =>
  ("name" in node.parent &&
    node.parent.name === node &&
    !ts.isExportSpecifier(node.parent) &&
    !ts.isPropertyAccessExpression(node.parent) &&
    !ts.isShorthandPropertyAssignment(node.parent)) ||
  ts.isImportSpecifier(node.parent) ||
  ts.isImportClause(node.parent);

const isClassRead = (node: ts.Identifier) => {
  const use = getNameUse(node);
  const parent = use.parent;
  return (
    ts.isExportSpecifier(parent) ||
    ts.isExportAssignment(parent) ||
    ts.isExpressionWithTypeArguments(parent) ||
    ((ts.isNewExpression(parent) || ts.isPropertyAccessExpression(parent)) &&
      parent.expression === use) ||
    (ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
      parent.right === use)
  );
};

const getStaticOwner = (node: ts.Node) => {
  const member = ts.findAncestor(
    node,
    (outer) =>
      ts.isClassElement(outer) || ts.isFunctionDeclaration(outer) || ts.isFunctionExpression(outer),
  );
  return member !== undefined &&
    ts.isClassLike(member.parent) &&
    (ts.isClassStaticBlockDeclaration(member) ||
      (ts.canHaveModifiers(member) && hasModifier(member, ts.SyntaxKind.StaticKeyword)))
    ? member.parent
    : undefined;
};

/** The code that may change an object or a class, and what to do about it. */
export interface Change {
  node: ts.Node;
  text: string;
  advice?: string;
}

interface ObjectCheck {
  isFixed: boolean;
  /** The code that keeps a constant of plain values from being fixed. */
  change: Change | undefined;
}

const UNKNOWN_OBJECT: ObjectCheck = { isFixed: false, change: undefined };

const getClassSymbol = (
  checker: ts.TypeChecker,
  declaration: ts.ClassLikeDeclaration | undefined,
) => {
  if (declaration === undefined) return undefined;
  const parent = declaration.parent;
  const name = declaration.name ?? (ts.isVariableDeclaration(parent) ? parent.name : undefined);
  return name && checker.getSymbolAtLocation(name);
};

/** Tells whether a use of an object reads a field that its literal names, another field, or passes the whole object on. */
export const getObjectUse = (node: ts.Identifier, literal: ts.ObjectLiteralExpression) => {
  if (!isFieldRead(node)) return "whole";
  const parent = getNameUse(node).parent;
  const names = new Set(literal.properties.map((property) => property.name?.getText()));
  const isOwn =
    ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)
      ? parent.name.elements.every((element) =>
          names.has((element.propertyName ?? element.name).getText()),
        )
      : ts.isPropertyAccessExpression(parent) && names.has(parent.name.text);
  return isOwn ? "own" : "inherited";
};

/** Finds which constant objects no code of the program can change, and the code that may change the others. */
export const createConstants = (
  checker: ts.TypeChecker,
  files: readonly ts.SourceFile[],
  isFrozen: (declaration: ts.VariableDeclaration) => boolean,
  getPrototypeWrite: () => ts.Node | undefined,
) => {
  const escaped = new Map<ts.Symbol, ts.Node>();
  const exported = new Map<ts.Symbol, ts.Node>();
  const passedClasses = new Set<ts.Symbol>();
  const compared = new Set<ts.Symbol>();
  const frozen: ts.VariableDeclaration[] = [];
  let evalCall: ts.Node | undefined;
  let freezeWrite: ts.Node | undefined;

  const visitName = (node: ts.Identifier) => {
    if (isDeclared(node)) return;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined) return;
    const uses =
      ts.isExportSpecifier(node.parent) || ts.isExportAssignment(node.parent) ? exported : escaped;
    if (!isFieldRead(node) && !isCompared(node) && !uses.has(symbol)) uses.set(symbol, node);
    if (isCompared(node) && !isComparedWithResult(node)) compared.add(symbol);
    if (!isClassRead(node)) passedClasses.add(symbol);
  };

  const visit = (node: ts.Node) => {
    if ((ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) || isHelper(node)) return;
    if (ts.isIdentifier(node)) visitName(node);
    if (
      ts.isVariableDeclaration(node) &&
      isConst(node) &&
      node.initializer !== undefined &&
      getFrozenObject(checker, node.initializer) !== undefined
    ) {
      frozen.push(node);
    }
    if (ts.isCallExpression(node)) {
      const callee = skipCasts(node.expression);
      if (ts.isIdentifier(callee) && callee.text === "eval") evalCall ??= node;
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "freeze" &&
      isWrittenInPattern(node)
    ) {
      freezeWrite ??= node;
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword && !ts.isPropertyAccessExpression(node.parent)) {
      const symbol = getClassSymbol(checker, getStaticOwner(node));
      if (symbol !== undefined) passedClasses.add(symbol);
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  const isProgramWriting = files.some(isWritingObjects);

  const findExport = (declaration: ts.VariableDeclaration) => {
    const symbol = checker.getSymbolAtLocation(declaration.name);
    return (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0
      ? declaration
      : symbol && exported.get(symbol);
  };

  return {
    frozen,
    getLiteral: (declaration: ts.Declaration) =>
      isConst(declaration) && declaration.initializer !== undefined
        ? (getPlainObject(checker, declaration.initializer) ??
          getFrozenObject(checker, declaration.initializer))
        : undefined,
    checkObject: (declaration: ts.Declaration): ObjectCheck => {
      if (!isConst(declaration) || declaration.initializer === undefined) return UNKNOWN_OBJECT;
      const name = declaration.name.getText();
      if (getFrozenObject(checker, declaration.initializer) !== undefined) {
        return freezeWrite === undefined
          ? { isFixed: isFrozen(declaration), change: undefined }
          : {
              isFixed: false,
              change: {
                node: freezeWrite,
                text: `this may replace Object.freeze, so ${name} may not be frozen`,
              },
            };
      }
      if (getPlainObject(checker, declaration.initializer) === undefined) return UNKNOWN_OBJECT;
      const symbol = checker.getSymbolAtLocation(declaration.name);
      const node = evalCall ?? (symbol && escaped.get(symbol)) ?? findExport(declaration);
      const prototypeWrite = getPrototypeWrite();
      if (node === undefined && prototypeWrite !== undefined) {
        return {
          isFixed: false,
          change: {
            node: prototypeWrite,
            text: `this changes Object.prototype, so other code may get ${name}`,
            advice: `If nothing writes ${name}, declare it with Object.freeze`,
          },
        };
      }
      return {
        isFixed: node === undefined,
        change: node && {
          node,
          text:
            symbol !== undefined && compared.has(symbol)
              ? `this may let code write ${name}, or pass it back as an argument`
              : `this may let code write ${name}`,
          advice:
            symbol !== undefined && compared.has(symbol)
              ? `If nothing writes ${name}, declare it with Object.freeze. The claim must then also hold when the argument is ${name}`
              : `If nothing writes ${name}, declare it with Object.freeze, as in const ${name} = Object.freeze({ … })`,
        },
      };
    },
    isRefused: (declaration: ts.Declaration) =>
      isProgramWriting || !isConst(declaration) || !isBareLiteral(declaration),
    isOnlyExported: (declaration: ts.Declaration) => {
      const symbol = isConst(declaration)
        ? checker.getSymbolAtLocation(declaration.name)
        : undefined;
      return (
        isConst(declaration) &&
        declaration.initializer !== undefined &&
        isBareLiteral(declaration) &&
        getPlainObject(checker, declaration.initializer) !== undefined &&
        symbol !== undefined &&
        evalCall === undefined &&
        !isProgramWriting &&
        !escaped.has(symbol)
      );
    },
    isClassPassed: (declaration: ts.ClassLikeDeclaration) => {
      const symbol = getClassSymbol(checker, declaration);
      return symbol !== undefined && passedClasses.has(symbol);
    },
  };
};

export type Constants = ReturnType<typeof createConstants>;
