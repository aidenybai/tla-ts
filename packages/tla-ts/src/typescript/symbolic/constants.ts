import ts from "@typescript/typescript6";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { isPrimitiveType } from "../proof-domains";

export const HELPER_PREFIX = "$tla";

const CODE_NAMES = new Set(["Function", "eval"]);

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

const isPackageImport = (node: ts.Node) =>
  (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
  node.moduleSpecifier !== undefined &&
  ts.isStringLiteral(node.moduleSpecifier) &&
  node.moduleSpecifier.text !== "tla" &&
  !node.moduleSpecifier.text.startsWith(".");

const isReturningConstructor = (node: ts.Node) =>
  ts.isReturnStatement(node) &&
  node.expression !== undefined &&
  ts.findAncestor(node, ts.isFunctionLike)?.kind === ts.SyntaxKind.Constructor;

const isConstAssertion = (node: ts.Node) =>
  ts.isAssertionExpression(node) &&
  ts.isTypeReferenceNode(node.type) &&
  node.type.typeName.getText() === "const";

/** The values that a library, or code that isn't known, gets from this call. */
const listPassed = (checker: ts.TypeChecker, node: ts.Node): readonly ts.Expression[] => {
  if (ts.isTaggedTemplateExpression(node)) {
    return ts.isTemplateExpression(node.template)
      ? node.template.templateSpans.map((span) => span.expression)
      : [];
  }
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return [];
  const declaration = checker.getResolvedSignature(node)?.getDeclaration();
  return declaration === undefined || declaration.getSourceFile().isDeclarationFile
    ? (node.arguments ?? []).map((argument) =>
        ts.isSpreadElement(argument) ? argument.expression : argument,
      )
    : [];
};

const isCallee = (node: ts.Node): boolean =>
  (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)) &&
  node.parent.expression === node;

/** Whether this names a function of a library without calling it, so that other code can. */
const isLibraryFunctionValue = (checker: ts.TypeChecker, node: ts.Node) =>
  (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
  !isCallee(node) &&
  checker
    .getTypeAtLocation(node)
    .getCallSignatures()
    .some((signature) => signature.getDeclaration()?.getSourceFile().isDeclarationFile === true);

const isPlainObject = (checker: ts.TypeChecker, node: ts.Expression) =>
  ts.isObjectLiteralExpression(node) &&
  node.properties.every(
    (property) =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text !== "__proto__" &&
      isPrimitiveType(checker.getTypeAtLocation(property.initializer)),
  );

const isWrittenInPattern = (node: ts.Node): boolean => {
  const parent = node.parent;
  if (getWrittenTarget(parent) === node) return true;
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
    return parent.initializer === node;
  }
  return (
    (ts.isArrayLiteralExpression(parent) ||
      ts.isObjectLiteralExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isSpreadElement(parent) ||
      ts.isSpreadAssignment(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isNonNullExpression(parent)) &&
    isWrittenInPattern(parent)
  );
};

/** Whether this name is only the object of a read of one field, as in `limits.max`. */
const isFieldRead = (node: ts.Identifier) => {
  const use =
    ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  const access = use.parent;
  return (
    ts.isPropertyAccessExpression(access) &&
    access.expression === use &&
    !(ts.isCallExpression(access.parent) && access.parent.expression === access) &&
    !isWrittenInPattern(access)
  );
};

const isDeclared = (node: ts.Identifier) =>
  ("name" in node.parent &&
    node.parent.name === node &&
    !ts.isPropertyAccessExpression(node.parent)) ||
  ts.isImportSpecifier(node.parent) ||
  ts.isExportSpecifier(node.parent) ||
  ts.isImportClause(node.parent) ||
  ts.isExportAssignment(node.parent);

/** Whether this use of a class can't change it: a construction, a subclass, or a read of a member. */
const isClassRead = (node: ts.Identifier) => {
  const use =
    ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  const parent = use.parent;
  if (ts.isNewExpression(parent)) return parent.expression === use;
  if (ts.isExpressionWithTypeArguments(parent)) return true;
  if (ts.isBinaryExpression(parent)) {
    return parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === use;
  }
  if (!ts.isPropertyAccessExpression(parent) || parent.expression !== use) return false;
  if (parent.name.text !== "prototype") return !isWrittenInPattern(parent);
  const member = parent.parent;
  return (
    ts.isPropertyAccessExpression(member) &&
    member.expression === parent &&
    !isWrittenInPattern(member)
  );
};

const getMemberName = (member: ts.ClassElement) => member.name?.getText();

/** Tells which objects and classes no code of the program can change. */
export const createConstants = (checker: ts.TypeChecker, files: readonly ts.SourceFile[]) => {
  const escaped = new Set<ts.Symbol>();
  const changed = new Set<ts.Symbol>();
  const writtenNames = new Set<string>();
  const exposed = new Set<ts.Type>();
  let isReachedByName = false;
  let isOpaque = false;
  let isPrototypeRead = false;

  const visitName = (node: ts.Identifier) => {
    if (CODE_NAMES.has(node.text)) isOpaque = true;
    if (isDeclared(node)) return;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined) return;
    if (!isFieldRead(node)) escaped.add(symbol);
    if (!isClassRead(node)) changed.add(symbol);
    if (
      symbol.declarations?.some(ts.isSourceFile) === true &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node)
    ) {
      isReachedByName = true;
    }
  };

  const visit = (node: ts.Node) => {
    if ((ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) || isHelper(node)) return;
    if (node.kind === ts.SyntaxKind.ImportKeyword) isReachedByName = true;
    if (
      isPackageImport(node) ||
      isReturningConstructor(node) ||
      isLibraryFunctionValue(checker, node) ||
      (ts.isAssertionExpression(node) && !isConstAssertion(node))
    ) {
      isOpaque = true;
    }
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && PROTOTYPE_NAMES.has(node.text)) {
      isPrototypeRead = true;
    }
    for (const passed of listPassed(checker, node)) exposed.add(checker.getTypeAtLocation(passed));
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      isWrittenInPattern(node)
    ) {
      exposed.add(checker.getTypeAtLocation(node.expression));
      if (ts.isPropertyAccessExpression(node)) writtenNames.add(node.name.text);
      else isPrototypeRead = true;
    }
    if (ts.isIdentifier(node)) visitName(node);
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);

  const isMaybe = (type: ts.Type, target: ts.Type): boolean => {
    if (type.isUnion()) return type.types.some((part) => isMaybe(part, target));
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return true;
    if (type.flags & ts.TypeFlags.TypeParameter) {
      const constraint = checker.getBaseConstraintOfType(type);
      return constraint === undefined || isMaybe(constraint, target);
    }
    return checker.isTypeAssignableTo(target, type) || checker.isTypeAssignableTo(type, target);
  };

  return {
    isFixed: (declaration: ts.Declaration) => {
      if (
        !ts.isVariableDeclaration(declaration) ||
        (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0 ||
        declaration.initializer === undefined ||
        !isPlainObject(checker, declaration.initializer)
      ) {
        return false;
      }
      const symbol = checker.getSymbolAtLocation(declaration.name);
      if (symbol === undefined) return false;
      const type = checker.getTypeAtLocation(declaration);
      return (
        (!isReachedByName && !escaped.has(symbol)) ||
        (!isOpaque && ![...exposed].some((innerType) => isMaybe(innerType, type)))
      );
    },
    isKnownClass: (declaration: ts.ClassLikeDeclaration) => {
      const symbol =
        declaration.name === undefined ? undefined : checker.getSymbolAtLocation(declaration.name);
      return (
        !isPrototypeRead &&
        !isReachedByName &&
        (symbol === undefined || !changed.has(symbol)) &&
        !declaration.members.some(
          (member) =>
            !ts.isPropertyDeclaration(member) && writtenNames.has(getMemberName(member) ?? ""),
        )
      );
    },
  };
};

export type Constants = ReturnType<typeof createConstants>;
