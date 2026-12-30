import ts from "@typescript/typescript6";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { isLocalsTypeNode } from "../spec/locals";
import { GLOBAL_OBJECTS } from "../spec/replaced-builtins";
import { isLibraryNode } from "./class-members";

const HELPER_PREFIX = "$tla";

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

const isFunctionValue = (node: ts.Expression | undefined) =>
  node !== undefined &&
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node));

const isInFunction = (node: ts.Node) =>
  ts.findAncestor(node.parent, (outer) => ts.isFunctionLike(outer)) !== undefined;

const isStatic = (node: ts.Declaration) =>
  (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static) !== 0;

const isConst = (node: ts.VariableDeclaration) =>
  (ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const) !== 0;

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

const getWrittenTarget = (node: ts.Node) => {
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

const REPLACING_NAMES = new Set([...CODE_NAMES, ...GLOBAL_OBJECTS]);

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

const isNamed = (node: ts.Node, names: ReadonlySet<string>) =>
  (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && names.has(node.text);

const isCast = (
  node: ts.Node,
): node is
  | ts.AsExpression
  | ts.SatisfiesExpression
  | ts.NonNullExpression
  | ts.ParenthesizedExpression =>
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isParenthesizedExpression(node);

const withoutCasts = (node: ts.Expression): ts.Expression =>
  isCast(node) ? withoutCasts(node.expression) : node;

const getOutermostCast = (node: ts.Node): ts.Node =>
  isCast(node.parent) ? getOutermostCast(node.parent) : node;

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

const isObjectWrite = (node: ts.Node) => {
  const target = getWrittenTarget(node);
  return (
    (target !== undefined && !ts.isIdentifier(target)) ||
    ((ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)) ||
    (isNamed(node, WRITING_NAMES) && getFrozenLiteral(node.parent.parent) === undefined)
  );
};

const isPropertyName = (node: ts.Identifier) =>
  (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
  (ts.isBindingElement(node.parent) && node.parent.propertyName === node);

const isHelper = (node: ts.Node) =>
  (ts.isVariableDeclaration(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node)) &&
  node.name !== undefined &&
  ts.isIdentifier(node.name) &&
  node.name.text.startsWith(HELPER_PREFIX);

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

/** Whether this code may write into an object that isn't the instance whose method runs. */
export const isWritingObjects = (node: ts.Node): boolean => {
  if (isLocalsTypeNode(node) || isHelper(node)) return false;
  const target = getWrittenTarget(node);
  return (
    (isObjectWrite(node) && (target === undefined || !isOwnField(target))) ||
    isPackageImport(node) ||
    ts.forEachChild(node, isWritingObjects) === true
  );
};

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

const isReplacingObject = (node: ts.Node): boolean => {
  if (isLocalsTypeNode(node) || isHelper(node)) return false;
  return (
    (ts.isIdentifier(node) &&
      node.text === "Object" &&
      !(
        ts.isPropertyAccessExpression(node.parent) &&
        node.parent.expression === node &&
        !isInWrittenTarget(node)
      )) ||
    isNamed(node, REPLACING_NAMES) ||
    ts.forEachChild(node, isReplacingObject) === true
  );
};

/** Reads what the code of these declarations may do with the variables and objects of the program's modules. */
export const readStateUse = (
  checker: ts.TypeChecker,
  roots: readonly ts.Declaration[],
  files: readonly ts.SourceFile[],
): StateUse => {
  const seen = new Set<ts.Node>();
  const unshared = new Set<ts.Node>();
  const use: StateUse = { states: [], isWriting: false };

  const isPlainObject = (node: ts.Expression | undefined) =>
    node !== undefined &&
    ts.isObjectLiteralExpression(node) &&
    node.properties.every(
      (property) =>
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text !== "__proto__" &&
        isPrimitiveType(checker.getTypeAtLocation(property.initializer)),
    );

  const isPlainList = (node: ts.Expression) =>
    ts.isArrayLiteralExpression(node) &&
    node.elements.every(
      (element) =>
        !ts.isSpreadElement(element) &&
        !ts.isOmittedExpression(element) &&
        isPrimitiveType(checker.getTypeAtLocation(element)),
    );

  const isFrozen = (node: ts.Expression | undefined) => {
    const frozen = getFrozenLiteral(node);
    return (
      frozen !== undefined &&
      getValueSymbol(checker, frozen.freezer)?.declarations?.every(isLibraryNode) === true &&
      (isPlainObject(frozen.held) || isPlainList(frozen.held))
    );
  };

  const getKind = (declaration: ts.Declaration): StateKind => {
    if (isPrimitiveType(checker.getTypeAtLocation(declaration))) return "primitive";
    return ts.isVariableDeclaration(declaration) &&
      isConst(declaration) &&
      (isPlainObject(declaration.initializer) || isFrozen(declaration.initializer))
      ? "constant"
      : "object";
  };

  const listOwnKeys = (literal: ts.Expression | undefined): readonly string[] => {
    if (literal === undefined) return [];
    if (isPlainList(literal) && ts.isArrayLiteralExpression(literal))
      return ["length", ...literal.elements.keys().map(String)];
    return ts.isObjectLiteralExpression(literal) && isPlainObject(literal)
      ? literal.properties.flatMap((property) =>
          property.name !== undefined && ts.isIdentifier(property.name) ? [property.name.text] : [],
        )
      : [];
  };

  const isUnshared = (declaration: ts.Declaration) => {
    if (
      !ts.isVariableDeclaration(declaration) ||
      !ts.isIdentifier(declaration.name) ||
      !isConst(declaration) ||
      (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0
    ) {
      return false;
    }
    const name = declaration.name;
    const initializer = declaration.initializer && withoutCasts(declaration.initializer);
    const frozen = getFrozenLiteral(initializer);
    const keys = new Set(listOwnKeys(frozen ? withoutCasts(frozen.held) : initializer));
    if (
      keys.size === 0 ||
      (frozen !== undefined && (!isFrozen(initializer) || files.some(isReplacingObject)))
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
      const held = getOutermostCast(node);
      const read = held.parent;
      const key =
        ts.isPropertyAccessExpression(read) && read.expression === held
          ? read.name.text
          : ts.isElementAccessExpression(read) &&
              read.expression === held &&
              (ts.isStringLiteralLike(read.argumentExpression) ||
                ts.isNumericLiteral(read.argumentExpression))
            ? read.argumentExpression.text
            : undefined;
      return (
        key === undefined || !keys.has(key) || (frozen === undefined && isInWrittenTarget(node))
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
    if (node.text.startsWith(HELPER_PREFIX)) return;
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
