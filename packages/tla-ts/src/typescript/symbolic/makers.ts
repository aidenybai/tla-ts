import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { isOfProgram } from "./class-members";
import { getOutermostCast, isConst, isStatic } from "./read-state";
import { isMemberAccess } from "./skipped-writes";

const SUPER = ts.SyntaxKind.SuperKeyword;

const GIVING_METHODS = new Set(["assign", "freeze", "preventExtensions", "seal"]);

const REFLECTING_NAMES = new Set([
  "__proto__",
  "constructor",
  "eval",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "setPrototypeOf",
]);

interface FunctionUses {
  assigned: ReadonlySet<string>;
  /** The names of members that code may run on another receiver than the object before the dot. */
  detached: ReadonlySet<string>;
  /** Whether code may take a member of a class without naming it, or run a getter on another receiver. */
  isReflecting: boolean;
}

interface MadeFunction {
  kind: "function";
  node: ts.Node;
}

interface MadeObject {
  kind: "object";
}

type Maker = MadeFunction | MadeObject;

const isMemberKey = (node: ts.Node) =>
  isMemberAccess(node.parent) && node.parent.expression !== node;

const isReflectingCall = (node: ts.Identifier) => {
  const access = node.parent;
  const call = access.parent;
  if (node.text !== "Reflect" || isMemberKey(node)) return false;
  if (!ts.isPropertyAccessExpression(access) || !ts.isCallExpression(call)) return true;
  const name = access.name.text;
  return (
    call.expression !== access ||
    call.arguments.some(ts.isSpreadElement) ||
    (name === "get" && call.arguments.length > 2) ||
    (name === "set" && call.arguments.length > 3)
  );
};

const isRunOnHolder = (node: ts.Node) => {
  const access = node.parent;
  if (!isMemberAccess(access)) return "name" in access && access.name === node;
  const user = getOutermostCast(access).parent;
  return ts.isCallExpression(user) && skipCasts(user.expression) === access;
};

const isOtherMaker = (declaration: ts.Declaration) => (other: ts.Declaration) =>
  other !== declaration &&
  (ts.isFunctionDeclaration(other) ||
    ts.isVariableDeclaration(other) ||
    ts.isModuleDeclaration(other));

const findMember = (node: ts.Node) => {
  let current = node.parent;
  while (
    ts.isArrowFunction(current) ||
    !(ts.isFunctionLike(current) || ts.isClassElement(current))
  ) {
    if (ts.isSourceFile(current) || ts.isComputedPropertyName(current)) return undefined;
    current = current.parent;
  }
  return ts.isClassElement(current) && ts.isClassLike(current.parent)
    ? { node: current, owner: current.parent }
    : undefined;
};

const getMemberName = (member: ts.ClassElement) => {
  const name = member.name;
  return name !== undefined && (ts.isMemberName(name) || ts.isStringLiteralLike(name))
    ? name.text
    : undefined;
};

const readUses = (
  files: readonly ts.SourceFile[],
  isTakingAny: (node: ts.Node) => boolean,
): FunctionUses => {
  const assigned = new Set<string>();
  const detached = new Set<string>();
  const inherited: { name: string; runner: string | undefined }[] = [];
  let isReflecting = false;
  const visit = (node: ts.Node) => {
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
    isReflecting ||= isTakingAny(node);
    if (ts.isIdentifier(node)) {
      isReflecting ||= isReflectingCall(node);
      if (!isMemberKey(node) && isInTarget(getOutermostCast(node))) assigned.add(node.text);
    }
    if (ts.isMemberName(node) || ts.isStringLiteralLike(node)) {
      isReflecting ||= REFLECTING_NAMES.has(node.text);
      if (!isRunOnHolder(node)) detached.add(node.text);
      else if (isMemberAccess(node.parent) && node.parent.expression.kind === SUPER) {
        const runner = findMember(node);
        inherited.push({ name: node.text, runner: runner && getMemberName(runner.node) });
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  let count = -1;
  while (count !== detached.size) {
    count = detached.size;
    for (const call of inherited) {
      if (call.runner === undefined || detached.has(call.runner)) detached.add(call.name);
    }
  }
  return { assigned, detached, isReflecting };
};

const isMadeByConstructor = (member: ts.ClassElement) =>
  ts.isConstructorDeclaration(member) ||
  ts.isPropertyDeclaration(member) ||
  ts.isClassStaticBlockDeclaration(member);

/** Creates a search for the code that makes the one value that an expression can stand for. */
export const createMakerFinder = (
  files: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
  isTakingAny: (node: ts.Node) => boolean,
) => {
  let known: FunctionUses | undefined;

  const findReceiver = (node: ts.Node, uses: FunctionUses): Maker | undefined => {
    const member = findMember(node);
    if (member === undefined) return undefined;
    const name = getMemberName(member.node);
    const isKept =
      isMadeByConstructor(member.node) ||
      (!uses.isReflecting &&
        (ts.isAccessor(member.node) || (name !== undefined && !uses.detached.has(name))));
    if (!isKept) return undefined;
    const isOfClass = ts.isClassStaticBlockDeclaration(member.node) || isStatic(member.node);
    if (isOfClass) return { kind: "function", node: member.owner };
    return isMadeByConstructor(member.node) && member.owner.heritageClauses !== undefined
      ? undefined
      : { kind: "object" };
  };

  const findGiven = (call: ts.CallExpression, uses: FunctionUses) => {
    if (!ts.isIdentifier(call.expression) || uses.assigned.has(call.expression.text)) {
      return undefined;
    }
    const declaration = getValueSymbol(checker, call.expression)?.valueDeclaration;
    const isFixed =
      declaration !== undefined && ts.isVariableDeclaration(declaration) && isConst(declaration);
    const made = isFixed && declaration.initializer && skipCasts(declaration.initializer);
    return made && ts.isArrowFunction(made) && !ts.isBlock(made.body) ? made.body : undefined;
  };

  return (holder: ts.Expression): Maker | undefined => {
    known ??= readUses(files, isTakingAny);
    const visited = new Set<ts.Node>();
    let current = skipCasts(holder);
    while (!visited.has(current)) {
      visited.add(current);
      if (current.kind === ts.SyntaxKind.ThisKeyword) return findReceiver(current, known);
      if (ts.isClassLike(current) || ts.isFunctionLike(current)) {
        return { kind: "function", node: current };
      }
      if (ts.isObjectLiteralExpression(current) || ts.isArrayLiteralExpression(current)) {
        return { kind: "object" };
      }
      if (ts.isNewExpression(current)) {
        const made =
          ts.isIdentifier(current.expression) && !known.assigned.has(current.expression.text)
            ? getValueSymbol(checker, current.expression)?.valueDeclaration
            : undefined;
        const isPlain =
          made !== undefined &&
          ts.isClassLike(made) &&
          made.heritageClauses === undefined &&
          !made.members.some(ts.isConstructorDeclaration);
        return isPlain ? { kind: "object" } : undefined;
      }
      if (ts.isCallExpression(current)) {
        const given = findGiven(current, known);
        if (given !== undefined) {
          current = skipCasts(given);
          continue;
        }
        const method = current.expression;
        const isOfObject =
          ts.isPropertyAccessExpression(method) &&
          method.expression.getText() === "Object" &&
          !isOfProgram(method.expression, checker) &&
          !known.assigned.has("Object") &&
          !known.detached.has(method.name.text) &&
          current.arguments.length > 0;
        if (!isOfObject) return undefined;
        if (method.name.text === "create") return { kind: "object" };
        if (!GIVING_METHODS.has(method.name.text)) return undefined;
        current = skipCasts(current.arguments[0]);
        continue;
      }
      const symbol = ts.isIdentifier(current) ? getValueSymbol(checker, current) : undefined;
      const declaration = symbol?.valueDeclaration;
      if (declaration === undefined || symbol?.declarations?.some(isOtherMaker(declaration))) {
        return undefined;
      }
      const name = ts.getNameOfDeclaration(declaration);
      if (name === undefined || !ts.isIdentifier(name) || known.assigned.has(name.text)) {
        return undefined;
      }
      if (ts.isClassLike(declaration) || ts.isFunctionDeclaration(declaration)) {
        return { kind: "function", node: declaration };
      }
      const isFixed = ts.isVariableDeclaration(declaration) && isConst(declaration);
      if (!isFixed || declaration.initializer === undefined) return undefined;
      current = skipCasts(declaration.initializer);
    }
    return undefined;
  };
};
