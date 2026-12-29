import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { isPrimitiveType } from "../proof-domains";
import { isLibraryNode } from "./class-members";
import { getWrittenTarget, HELPER_PREFIX, type Constants } from "./constants";

type StateKind = "primitive" | "constant" | "object";

interface NamedState {
  name: string;
  kind: StateKind;
  isAssigned: boolean;
  isPlain: boolean;
}

/** What a piece of code does with state, through every function that it names. */
export interface StateUse {
  states: NamedState[];
  isWriting: boolean;
  isCallingUnknown: boolean;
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

const WRITING_NAMES = new Set(["Object", "Reflect", "apply", "bind", "call"]);

const isObjectWrite = (node: ts.Node) => {
  const target = getWrittenTarget(node);
  return (
    (target !== undefined && !ts.isIdentifier(target)) ||
    ((ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)) ||
    (ts.isIdentifier(node) && WRITING_NAMES.has(node.text))
  );
};

const isPropertyName = (node: ts.Identifier) =>
  (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
  (ts.isBindingElement(node.parent) && node.parent.propertyName === node);

/** Reads what the code of these declarations may do with the variables and objects of the program's modules. */
export const readStateUse = (
  checker: ts.TypeChecker,
  constants: Constants,
  roots: readonly ts.Declaration[],
): StateUse => {
  const seen = new Set<ts.Node>();
  const use: StateUse = { states: [], isWriting: false, isCallingUnknown: false };

  const getKind = (declaration: ts.Declaration): StateKind => {
    if (isPrimitiveType(checker.getTypeAtLocation(declaration))) return "primitive";
    return constants.isFixed(declaration) ? "constant" : "object";
  };

  const isFixed = (declaration: ts.Declaration) =>
    ts.isVariableDeclaration(declaration) &&
    isConst(declaration) &&
    (isFunctionValue(declaration.initializer) || getKind(declaration) === "primitive");

  const visitDeclaration = (declaration: ts.Declaration, name: string, isAssigned: boolean) => {
    if (isLibraryNode(declaration)) return;
    if (ts.isClassLike(declaration) && !constants.isKnownClass(declaration)) {
      use.states.push({ name, kind: "object", isAssigned, isPlain: false });
    }
    if (declaration.getSourceFile().isDeclarationFile) {
      use.states.push({ name, kind: "object", isAssigned, isPlain: false });
    } else if (ts.isPropertyDeclaration(declaration) && isStatic(declaration)) {
      use.states.push({
        name,
        kind: getKind(declaration),
        isAssigned,
        isPlain: constants.isPlain(declaration),
      });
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
      use.states.push({
        name,
        kind: getKind(declaration),
        isAssigned,
        isPlain: constants.isPlain(declaration),
      });
    }
  };

  const visitName = (node: ts.Identifier) => {
    if (node.text.startsWith(HELPER_PREFIX)) return;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined && isPropertyName(node) && node.text !== "constructor") return;
    if (symbol === undefined || ["constructor", "eval", "globalThis"].includes(node.text)) {
      use.states.push({ name: node.text, kind: "object", isAssigned: false, isPlain: false });
      return;
    }
    for (const declaration of symbol.declarations ?? []) {
      if (ts.isSourceFile(declaration)) {
        if (!ts.isPropertyAccessExpression(node.parent) || node.parent.expression !== node) {
          use.states.push({ name: node.text, kind: "object", isAssigned: false, isPlain: false });
        }
        continue;
      }
      visitDeclaration(declaration, node.text, isAssignmentTarget(node));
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

  const isUnknownCall = (node: ts.Node) =>
    (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
    node.expression.kind !== ts.SyntaxKind.SuperKeyword &&
    node.expression.kind !== ts.SyntaxKind.ImportKeyword &&
    checker.getTypeAtLocation(node.expression).getCallSignatures().length +
      checker.getTypeAtLocation(node.expression).getConstructSignatures().length ===
      0;

  const isFunctionCast = (node: ts.Node) =>
    ts.isAssertionExpression(node) &&
    checker.getTypeAtLocation(node).getCallSignatures().length > 0 &&
    checker.getTypeAtLocation(node.expression).getCallSignatures().length === 0;

  const visit = (node: ts.Node) => {
    if (seen.has(node) || (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node))) return;
    seen.add(node);
    if (isObjectWrite(node) || isLibraryCall(node)) use.isWriting = true;
    if (isUnknownCall(node) || isFunctionCast(node)) use.isCallingUnknown = true;
    if (node.kind === ts.SyntaxKind.ImportKeyword) {
      use.states.push({
        name: "an imported module",
        kind: "object",
        isAssigned: false,
        isPlain: false,
      });
    }
    if (ts.isIdentifier(node)) visitName(node);
    else ts.forEachChild(node, visit);
  };

  for (const root of roots) {
    visitDeclaration(root, ts.getNameOfDeclaration(root)?.getText() ?? "a value", false);
  }
  return use;
};

/** Lists the state that claims read, which leaves out constants and variables that they only assign. */
export const listReads = (claims: StateUse) =>
  claims.states.filter((state) => !state.isAssigned && state.kind !== "constant");

const isWritingShared = (reads: readonly NamedState[], code: StateUse) =>
  code.isWriting && reads.some((state) => state.kind === "object");

/** Whether this code may change the state that the claims read. */
export const isMaybeWriting = (reads: readonly NamedState[], code: StateUse) =>
  code.isCallingUnknown ||
  code.states.some((state) => state.kind !== "constant") ||
  isWritingShared(reads, code);

/** Whether an instance of a class may hold, or be, an object that a module holds too. */
export const isMaybeShared = (reads: readonly NamedState[], code: StateUse) =>
  code.states.some((state) => state.kind !== "primitive") || isWritingShared(reads, code);
