import ts from "@typescript/typescript6";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { isLibraryNode } from "./class-members";
import type { ModuleValues } from "./module-values";

export const HELPER_PREFIX = "$tla";

type StateKind = "primitive" | "constant" | "object";

interface NamedState {
  name: string;
  kind: StateKind;
  isAssigned: boolean;
  isWritten: boolean;
}

/** What a piece of code does with state, through every function that it names. */
export interface StateUse {
  states: NamedState[];
  isWriting: boolean;
}

export const isFunctionValue = (node: ts.Expression | undefined) =>
  node !== undefined &&
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node));

const isInFunction = (node: ts.Node) =>
  ts.findAncestor(node.parent, (outer) => ts.isFunctionLike(outer)) !== undefined;

export const isStatic = (node: ts.Declaration) =>
  (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static) !== 0;

export const isConst = (node: ts.Declaration) =>
  (ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const) !== 0;

const isLabel = (node: ts.Identifier) =>
  (ts.isLabeledStatement(node.parent) || ts.isBreakOrContinueStatement(node.parent)) &&
  node.parent.label === node;

const isAssignmentTarget = (node: ts.Node) =>
  ts.isBinaryExpression(node.parent) &&
  node.parent.left === node &&
  node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;

const isPrimitiveType = (type: ts.Type): boolean =>
  type.isUnion()
    ? type.types.every(isPrimitiveType)
    : (type.flags &
        (ts.TypeFlags.StringLike |
          ts.TypeFlags.NumberLike |
          ts.TypeFlags.BooleanLike |
          ts.TypeFlags.BigIntLike |
          ts.TypeFlags.Undefined |
          ts.TypeFlags.Null)) !==
      0;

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

export const getWrittenTarget = (node: ts.Node) => {
  if (ts.isDeleteExpression(node)) return node.expression;
  if (isUpdate(node)) return node.operand;
  return isAssignment(node) ? node.left : undefined;
};

const CODE_NAMES = new Set([
  "Function",
  "__defineGetter__",
  "__defineSetter__",
  "constructor",
  "eval",
]);

const WRITING_NAMES = new Set([
  ...CODE_NAMES,
  "Object",
  "Reflect",
  "__proto__",
  "apply",
  "bind",
  "call",
  "prototype",
]);

export const isWritingName = (name: string) => WRITING_NAMES.has(name);

const isNamed = (node: ts.Node, names: ReadonlySet<string>) =>
  (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && names.has(node.text);

export const getOutermostCast = (node: ts.Node): ts.Node =>
  ts.isExpression(node.parent) && skipCasts(node.parent) !== node.parent
    ? getOutermostCast(node.parent)
    : node;

const getInitializer = (declaration: ts.Declaration) =>
  ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined
    ? skipCasts(declaration.initializer)
    : declaration;

const BUILTIN_PATHS = new Set([
  "Function",
  "__proto__",
  "constructor",
  "eval",
  "globalThis",
  "prototype",
]);

const getFrozenLiteral = (node: ts.Node | undefined) => {
  if (
    node === undefined ||
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.name.text !== "freeze" ||
    !ts.isIdentifier(node.expression.expression) ||
    node.expression.expression.text !== "Object" ||
    node.arguments.length !== 1
  ) {
    return undefined;
  }
  const argument = node.arguments[0];
  const held = ts.isAsExpression(argument) ? argument.expression : argument;
  return ts.isObjectLiteralExpression(held) || ts.isArrayLiteralExpression(held)
    ? { freezer: node.expression.expression, held }
    : undefined;
};

export const isObjectWrite = (node: ts.Node) => {
  const target = getWrittenTarget(node);
  return (
    (target !== undefined && !ts.isIdentifier(target)) ||
    ((ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)) ||
    (isNamed(node, WRITING_NAMES) && getFrozenLiteral(node.parent.parent) === undefined)
  );
};

export const isDeclared = (node: ts.Identifier) =>
  (ts.isVariableDeclaration(node.parent) ||
    ts.isParameter(node.parent) ||
    ts.isBindingElement(node.parent) ||
    ts.isFunctionDeclaration(node.parent) ||
    ts.isClassDeclaration(node.parent)) &&
  node.parent.name === node;

export const isPropertyName = (node: ts.Identifier) =>
  (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
  (ts.isBindingElement(node.parent) && node.parent.propertyName === node) ||
  ts.isLabeledStatement(node.parent) ||
  ts.isBreakOrContinueStatement(node.parent);

export const isHelper = (node: ts.Node) =>
  (ts.isVariableDeclaration(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node)) &&
  node.name !== undefined &&
  ts.isIdentifier(node.name) &&
  node.name.text.startsWith(HELPER_PREFIX);

export const isInHelper = (node: ts.Node) => ts.findAncestor(node, isHelper) !== undefined;

const isContractMethod = (node: ts.Node) => {
  if (!ts.isPropertyAccessExpression(node)) return false;
  const argument = ts.isArrowFunction(node.parent) ? node.parent : node;
  return (
    ts.isCallExpression(argument.parent) &&
    ts.isIdentifier(argument.parent.expression) &&
    argument.parent.expression.text.startsWith(HELPER_PREFIX)
  );
};

const isPackageImport = (node: ts.Node) =>
  ts.isImportDeclaration(node) &&
  ts.isStringLiteral(node.moduleSpecifier) &&
  node.moduleSpecifier.text !== "tla" &&
  !node.moduleSpecifier.text.startsWith(".");

const isInWrittenTarget = (node: ts.Node) =>
  ts.findAncestor(
    node,
    (outer) =>
      outer.parent !== undefined &&
      (getWrittenTarget(outer.parent) === outer ||
        ((ts.isForOfStatement(outer.parent) || ts.isForInStatement(outer.parent)) &&
          outer.parent.initializer === outer)),
  ) !== undefined;

const isInOwnLiteral = (target: ts.Expression) => {
  if (!ts.isPropertyAccessExpression(target)) return false;
  const object = skipCasts(target.expression);
  if (!ts.isIdentifier(object)) return false;
  const declared: ts.Identifier[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === object.text && isDeclared(node)) declared.push(node);
    ts.forEachChild(node, visit);
  };
  const outermost = ts.findAncestor(target, (outer) => ts.isSourceFile(outer.parent));
  if (outermost !== undefined) visit(outermost);
  const declaration = declared[0]?.parent;
  if (declared.length !== 1 || !ts.isVariableDeclaration(declaration)) return false;
  const statement = declaration.parent.parent;
  return (
    ts.isVariableStatement(statement) &&
    ts.isBlock(statement.parent) &&
    ts.findAncestor(target, (outer) => outer === statement.parent) !== undefined &&
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
    declaration.initializer !== undefined &&
    ts.isObjectLiteralExpression(skipCasts(declaration.initializer))
  );
};

const isWriting = (node: ts.Node, isKnown: (target: ts.Expression) => boolean): boolean => {
  if (isLocalsTypeNode(node) || isHelper(node) || isContractMethod(node)) return false;
  const target = getWrittenTarget(node);
  return (
    (isObjectWrite(node) && (target === undefined || !isKnown(target))) ||
    isPackageImport(node) ||
    ts.forEachChild(node, (inner) => isWriting(inner, isKnown)) === true
  );
};

/** Whether this code may write into an object that isn't the instance whose method runs. */
export const isWritingObjects = (node: ts.Node) => isWriting(node, isOwnField);

/** Whether this code may write into one of JavaScript's own objects. */
export const isWritingBuiltins = (node: ts.Node) =>
  isWriting(node, (target) => isOwnField(target) || isInOwnLiteral(target));

const isDynamicKey = (node: ts.Node, checker: ts.TypeChecker) =>
  !ts.isStringLiteralLike(node) &&
  (checker.getTypeAtLocation(node).flags & ts.TypeFlags.NumberLike) === 0;

/** Whether this code may replace a part of a builtin, such as `Math.max`. */
export const isChangingBuiltins = (node: ts.Node, checker: ts.TypeChecker): boolean =>
  !isLocalsTypeNode(node) &&
  !isHelper(node) &&
  (((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && BUILTIN_PATHS.has(node.text)) ||
    (ts.isElementAccessExpression(node) && isDynamicKey(node.argumentExpression, checker)) ||
    ts.forEachChild(node, (inner) => isChangingBuiltins(inner, checker)) === true);

/** Reads what the code of these declarations may do with the variables and objects of the program's modules. */
export const readStateUse = (
  checker: ts.TypeChecker,
  roots: readonly ts.Declaration[],
  files: readonly ts.SourceFile[],
  values: ModuleValues,
): StateUse => {
  const seen = new Set<ts.Node>();
  const unshared = new Set<ts.Node>();
  const use: StateUse = { states: [], isWriting: false };

  const getKind = (declaration: ts.Declaration): StateKind => {
    const value = values.get(declaration)?.value;
    if (
      (value?.kind === "primitive" || ts.isPropertyDeclaration(declaration)) &&
      isPrimitiveType(checker.getTypeAtLocation(declaration))
    ) {
      return "primitive";
    }
    return value?.kind === "plain" &&
      value.isFlat &&
      isConst(declaration) &&
      (value.isLocked || ts.isObjectLiteralExpression(getInitializer(declaration)))
      ? "constant"
      : "object";
  };

  const isUnshared = (declaration: ts.Declaration) => {
    const held = values.get(declaration)?.value;
    const name = ts.getNameOfDeclaration(declaration);
    const value = getInitializer(declaration);
    if (
      held?.kind !== "plain" ||
      name === undefined ||
      !ts.isIdentifier(name) ||
      !(
        held.isLocked ||
        ts.isObjectLiteralExpression(value) ||
        ts.isArrayLiteralExpression(value)
      ) ||
      (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0
    ) {
      return false;
    }
    const isShared = (node: ts.Node): boolean => {
      if (isLocalsTypeNode(node)) return false;
      if (!ts.isIdentifier(node)) return ts.forEachChild(node, isShared) === true;
      if (node.text === "eval") return true;
      if (
        node === name ||
        node.text !== name.text ||
        getValueSymbol(checker, node)?.valueDeclaration !== declaration
      ) {
        return false;
      }
      const owner = getOutermostCast(node);
      const read = owner.parent;
      const key =
        ts.isPropertyAccessExpression(read) && read.expression === owner
          ? read.name.text
          : ts.isElementAccessExpression(read) &&
              read.expression === owner &&
              (ts.isStringLiteralLike(read.argumentExpression) ||
                ts.isNumericLiteral(read.argumentExpression))
            ? read.argumentExpression.text
            : undefined;
      return (
        key === undefined || !held.keys.has(key) || (!held.isLocked && isInWrittenTarget(node))
      );
    };
    return !files.some(isShared);
  };

  const isFixed = (declaration: ts.Declaration) =>
    ts.isVariableDeclaration(declaration) &&
    isConst(declaration) &&
    (isFunctionValue(declaration.initializer) || getKind(declaration) === "primitive");

  const visitDeclaration = (
    declaration: ts.Declaration,
    name: string,
    isAssigned: boolean,
    isWritten: boolean,
  ) => {
    if (isLibraryNode(declaration)) return;
    if (ts.isExportAssignment(declaration)) return visit(declaration.expression);
    if (unshared.has(declaration)) return;
    if (isUnshared(declaration)) {
      unshared.add(declaration);
      return;
    }
    if (declaration.getSourceFile().isDeclarationFile) {
      use.states.push({ name, kind: "object", isAssigned, isWritten });
    } else if (ts.isPropertyDeclaration(declaration) && isStatic(declaration)) {
      use.states.push({ name, kind: getKind(declaration), isAssigned, isWritten: true });
    } else if (
      ts.isFunctionLike(declaration) ||
      ts.isClassLike(declaration) ||
      isFixed(declaration)
    ) {
      visit(declaration);
    } else if (
      !ts.isParameter(declaration) &&
      !ts.isTypeParameterDeclaration(declaration) &&
      !ts.isPropertyDeclaration(declaration) &&
      !ts.isPropertySignature(declaration) &&
      !ts.isPropertyAssignment(declaration) &&
      !ts.isShorthandPropertyAssignment(declaration) &&
      !ts.isEnumDeclaration(declaration) &&
      !ts.isEnumMember(declaration) &&
      !isInFunction(declaration)
    ) {
      use.states.push({ name, kind: getKind(declaration), isAssigned, isWritten });
    }
  };

  const visitName = (node: ts.Identifier) => {
    if (node.text.startsWith(HELPER_PREFIX) || isLabel(node)) return;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined && isPropertyName(node) && node.text !== "constructor") return;
    if (symbol === undefined || ["constructor", "eval", "globalThis"].includes(node.text)) {
      use.states.push({ name: node.text, kind: "object", isAssigned: false, isWritten: true });
      return;
    }
    for (const declaration of symbol.declarations ?? []) {
      if (ts.isSourceFile(declaration)) {
        if (!ts.isPropertyAccessExpression(node.parent) || node.parent.expression !== node) {
          use.states.push({ name: node.text, kind: "object", isAssigned: false, isWritten: true });
        }
        continue;
      }
      visitDeclaration(declaration, node.text, isAssignmentTarget(node), isInWrittenTarget(node));
    }
  };

  const isLibraryCall = (node: ts.Node) =>
    ts.isCallExpression(node) &&
    !ts.isIdentifier(node.expression) &&
    checker
      .getSymbolAtLocation(
        ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression,
      )
      ?.declarations?.every((declaration) => !isLibraryNode(declaration)) !== true;

  const visit = (node: ts.Node) => {
    if (seen.has(node) || isLocalsTypeNode(node)) return;
    seen.add(node);
    if (isObjectWrite(node) || isLibraryCall(node)) use.isWriting = true;
    if (node.kind === ts.SyntaxKind.ImportKeyword) {
      use.states.push({
        name: "an imported module",
        kind: "object",
        isAssigned: false,
        isWritten: true,
      });
    }
    if (ts.isIdentifier(node)) visitName(node);
    else ts.forEachChild(node, visit);
  };

  for (const root of roots) {
    visitDeclaration(root, ts.getNameOfDeclaration(root)?.getText() ?? "a value", false, false);
  }
  return use;
};

const isWritingShared = (reads: readonly NamedState[], code: StateUse) =>
  code.isWriting && reads.some((state) => state.kind !== "primitive");

/** Whether this code may change the state that the claims read. */
export const isMaybeWriting = (
  reads: readonly NamedState[],
  code: StateUse,
  isConstantFixed: boolean,
) =>
  code.states.some((state) =>
    state.kind === "primitive" ? state.isWritten : state.kind === "object" || !isConstantFixed,
  ) || isWritingShared(reads, code);

/** Whether an instance of a class may hold, or be, an object that a module holds too. */
export const isMaybeShared = (reads: readonly NamedState[], code: StateUse) =>
  code.states.some((state) => state.kind !== "primitive") || isWritingShared(reads, code);
