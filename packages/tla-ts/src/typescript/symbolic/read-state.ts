import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { isPrimitiveType } from "../proof-domains";
import { isLibraryNode } from "./class-members";
import {
  getWrittenTarget,
  HELPER_PREFIX,
  getObjectUse,
  isCompared,
  type Change,
  type Constants,
} from "./constants";

type StateKind = "primitive" | "constant" | "object";

interface NamedState {
  name: string;
  kind: StateKind;
  /** The constant that this passes on as a whole, so that other code may read what it inherits. */
  whole?: ts.Declaration;
  isInherited?: boolean;
  /** The constant that no code of the program writes, but that outside code can reach. */
  exported?: ts.Declaration;
  isAssigned: boolean;
  isCompared?: boolean;
  node: ts.Node;
  change: Change | undefined;
}

/** What a piece of code does with state, through every function that it names. */
export interface StateUse {
  states: NamedState[];
  write: ts.Node | undefined;
  unknownCall: ts.Node | undefined;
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
  listAdditions: (declaration: ts.ClassLikeDeclaration) => readonly (ts.Node | undefined)[],
  roots: readonly ts.Declaration[],
): StateUse => {
  const seen = new Set<ts.Node>();
  const use: StateUse = { states: [], write: undefined, unknownCall: undefined };

  const isPrimitive = (declaration: ts.Declaration) =>
    isPrimitiveType(checker.getTypeAtLocation(declaration));

  const isFixed = (declaration: ts.Declaration): boolean =>
    ts.isVariableDeclaration(declaration) &&
    isConst(declaration) &&
    (isFunctionValue(declaration.initializer) ||
      isFunctionName(declaration.initializer) ||
      isPrimitive(declaration));

  const isFunctionName = (node: ts.Expression | undefined) =>
    node !== undefined &&
    ts.isIdentifier(node) &&
    checker.getTypeAtLocation(node).getCallSignatures().length > 0 &&
    getValueSymbol(checker, node)?.declarations?.every(
      (declaration) => ts.isFunctionLike(declaration) || isFixed(declaration),
    ) === true;

  const addObject = (name: string, node: ts.Node, isAssigned: boolean) =>
    use.states.push({ name, kind: "object", isAssigned, node, change: undefined });

  const addVariable = (
    declaration: ts.Declaration,
    name: string,
    node: ts.Node,
    isAssigned: boolean,
  ) => {
    if (isPrimitive(declaration)) {
      use.states.push({ name, kind: "primitive", isAssigned, node, change: undefined });
      return;
    }
    const check = constants.checkObject(declaration);
    const literal = constants.getLiteral(declaration);
    const objectUse =
      check.isFixed && literal !== undefined && ts.isIdentifier(node)
        ? getObjectUse(node, literal)
        : "inherited";
    if (check.isFixed) {
      use.states.push({
        name,
        kind: "constant",
        whole: objectUse === "whole" ? declaration : undefined,
        isInherited: objectUse === "inherited",
        isAssigned,
        node,
        change: undefined,
      });
    } else {
      use.states.push({
        name,
        kind: "object",
        exported: constants.isOnlyExported(declaration) ? declaration : undefined,
        isAssigned,
        isCompared: ts.isIdentifier(node) && isCompared(checker, node),
        node,
        change: check.change,
      });
    }
  };

  const visitDeclaration = (
    declaration: ts.Declaration,
    name: string,
    node: ts.Node,
    isAssigned: boolean,
  ) => {
    if (isLibraryNode(declaration)) return;
    if (declaration.getSourceFile().isDeclarationFile) {
      addObject(name, node, isAssigned);
    } else if (ts.isPropertyDeclaration(declaration) && isStatic(declaration)) {
      if (constants.isClassPassed(declaration.parent)) addObject(name, node, isAssigned);
      else addVariable(declaration, name, node, isAssigned);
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
      addVariable(declaration, name, node, isAssigned);
    }
  };

  const visitName = (node: ts.Identifier) => {
    if (node.text.startsWith(HELPER_PREFIX)) return;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined && isPropertyName(node) && node.text !== "constructor") return;
    if (symbol === undefined || ["constructor", "eval", "globalThis"].includes(node.text)) {
      addObject(node.text, node, false);
      return;
    }
    for (const declaration of symbol.declarations ?? []) {
      if (ts.isSourceFile(declaration)) {
        if (!ts.isPropertyAccessExpression(node.parent) || node.parent.expression !== node) {
          addObject(node.text, node, false);
        }
        continue;
      }
      visitDeclaration(declaration, node.text, node, isAssignmentTarget(node));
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

  const isUntypedFunction = (node: ts.Node) => {
    if (!ts.isExpression(node)) return false;
    const inner = ts.isAssertionExpression(node) ? node.expression : node;
    if (checker.getTypeAtLocation(inner).getCallSignatures().length > 0) return false;
    const type = ts.isAssertionExpression(node)
      ? checker.getTypeAtLocation(node)
      : (checker.getTypeAtLocation(node).flags & ts.TypeFlags.Any) !== 0
        ? checker.getContextualType(node)
        : undefined;
    return type !== undefined && type.getCallSignatures().length > 0;
  };

  const visit = (node: ts.Node) => {
    if (seen.has(node) || (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node))) return;
    seen.add(node);
    if (isObjectWrite(node) || isLibraryCall(node)) use.write ??= node;
    if (isUnknownCall(node) || isUntypedFunction(node)) use.unknownCall ??= node;
    if (node.kind === ts.SyntaxKind.ImportKeyword) {
      addObject("an imported module", node, false);
    }
    for (const added of ts.isClassLike(node) ? listAdditions(node) : []) {
      if (added === undefined) addObject("a method that the program replaces", node, false);
      else visit(added);
    }
    if (ts.isIdentifier(node)) visitName(node);
    else ts.forEachChild(node, visit);
  };

  for (const root of roots) {
    if (constants.isOnlyExported(root)) continue;
    visitDeclaration(root, ts.getNameOfDeclaration(root)?.getText() ?? "a value", root, false);
  }
  return use;
};

/** Lists the state that claims read, which leaves out the fields of constants and the variables that they only assign. */
export const listReads = (claims: StateUse) =>
  claims.states.flatMap((state) => {
    if (state.isAssigned || (state.kind === "constant" && state.isInherited !== true)) return [];
    return state.kind === "constant" ? [{ ...state, kind: "object" as const }] : [state];
  });

const isReadingObject = (reads: readonly NamedState[]) =>
  reads.some((state) => state.kind === "object");

/** Finds what in this code may change the state that the claims read. */
export const findWrite = (reads: readonly NamedState[], code: StateUse): Change | undefined => {
  const states = code.states.filter((named) => named.isCompared !== true);
  const state =
    states.find((named) => named.change !== undefined) ??
    states.find((named) => named.kind !== "constant");
  if (state !== undefined) {
    return state.change ?? { node: state.node, text: `this uses ${state.name}` };
  }
  if (code.unknownCall !== undefined) {
    return { node: code.unknownCall, text: "this may call any function" };
  }
  return code.write !== undefined && isReadingObject(reads)
    ? { node: code.write, text: "this may write any object" }
    : undefined;
};

/** Whether these are all static fields with plain values, which no instance of a class can be or hold. */
export const isReadingStaticValues = (checker: ts.TypeChecker, reads: readonly NamedState[]) =>
  reads.every((state) => {
    const declarations = getValueSymbol(checker, state.node)?.declarations ?? [];
    return (
      declarations.length > 0 &&
      declarations.every(
        (declaration) =>
          ts.isPropertyDeclaration(declaration) &&
          isStatic(declaration) &&
          !declaration.getSourceFile().isDeclarationFile &&
          isPrimitiveType(checker.getTypeAtLocation(declaration)),
      )
    );
  });

/** Whether an instance of a class may hold, or be, an object that a module holds too. */
export const isMaybeShared = (reads: readonly NamedState[], code: StateUse) =>
  code.states.some((state) => state.kind !== "primitive") ||
  (code.write !== undefined && isReadingObject(reads));
