import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";
import {
  ADDED_KEY,
  createBuiltinUses,
  findProgramFile,
  getDeclaredName,
  getReflected,
  isCallingPackage,
  isLocking,
  isPackageFile,
  HELD_KEY,
  listMembers,
  OWN_TAKEN_KEY,
  TAKEN_KEY,
  isRunningObject,
  isTypeOnly,
  PASSIVE_NAMES,
  READING_METHODS,
  RUNNING_METHODS,
} from "./builtin-uses";
import { isOfProgram } from "./class-members";
import { getGlobalEffect } from "./known-effects";
import {
  getOutermostCast,
  getWrittenTarget,
  isHelper,
  isHelperCall,
  SCHEDULERS,
} from "./read-state";
import { BUILTIN_METHODS, CALLING_METHODS, isMemberAccess, readCall } from "./skipped-writes";
import type { PackageSearch } from "./package-writes";
import { findResolvedWrites, type ResolvedWrites } from "./resolved-writes";
import {
  addChanges,
  addExtended,
  ANY_KEY,
  ANY_SYMBOL,
  type ChangeSearchOptions,
  createChanges,
} from "./values";

const DEFAULT_NAME = "default";

const PASSING_METHODS = new Set([
  ...SCHEDULERS,
  ...Object.getOwnPropertyNames(Promise.prototype),
  "abort",
  "addEventListener",
  "addListener",
  "dispatchEvent",
  "emit",
  "exit",
  "from",
  "inspect",
  "nextTick",
  "on",
  "once",
  "prependListener",
  "prependOnceListener",
  "publish",
  "run",
  "runInAsyncScope",
  "stat",
  "subscribe",
  "write",
]);

const PASSING_CLASSES = new Set(["AsyncLocalStorage", "CustomEvent", "WeakRef", "Writable"]);

const WRAPPING_METHODS = new Set(["bind", "callbackify", "promisify", "timerify"]);

const PROMISE_MAKERS = new Set(Object.getOwnPropertyNames(Promise));

const listNodes = (root: ts.Node, isWanted: (node: ts.Node) => boolean) => {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (isTypeOnly(node) || isHelper(node) || isHelperCall(node)) return;
    if (isWanted(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
};

const getName = (node: ts.Node) => {
  if (ts.isMemberName(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
    return node.text;
  }
  const isDefault =
    node.kind === ts.SyntaxKind.DefaultKeyword ||
    ts.isExportAssignment(node) ||
    (ts.isImportClause(node) && node.name !== undefined);
  return isDefault ? DEFAULT_NAME : undefined;
};

const isIntroducing = (node: ts.Node) =>
  isMemberAccess(node.parent)
    ? getWrittenTarget(node.parent.parent) === node.parent
    : ("name" in node.parent && node.parent.name === node) ||
      !(ts.isMemberName(node) || ts.isNumericLiteral(node));

const getUnit = (node: ts.Node): ts.Node => {
  let current = node;
  while (
    !ts.isParameter(current) &&
    !ts.isClassElement(current) &&
    !ts.isSourceFile(current.parent) &&
    (!ts.isStatement(current) || ts.isBlock(current))
  ) {
    current = current.parent;
  }
  return current;
};

const isDeclaringOnly = (unit: ts.Node, code: ts.Node) => {
  if (unit === code || !ts.isVariableStatement(unit)) return unit === code;
  const declarations = unit.declarationList.declarations;
  const value = declarations[0].initializer;
  return declarations.length === 1 && value !== undefined && skipCasts(value) === code;
};

const isReadingField = (node: ts.Node) =>
  isMemberAccess(node.parent) && getWrittenTarget(node.parent.parent) !== node.parent;

const isWritingField = (node: ts.Node) =>
  isMemberAccess(node.parent) && getWrittenTarget(node.parent.parent) === node.parent;

const isObjectLiteral = (node: ts.Node) =>
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isFunctionExpression(node);

const isOwner = (node: ts.Node) =>
  ts.isClassLike(node) || (ts.isFunctionLike(node) && !ts.isArrowFunction(node));

/** Creates a search for the keys of the members that a part of the program may change in JavaScript's own objects and in functions. It reads the code that the part may run, through every name that this code holds. */
export const createChangeSearch = (
  sourceFiles: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
  listPackageWrites: PackageSearch["listWrites"],
  getConstantText: (declaration: ts.Declaration) => string | undefined,
) => {
  const files = sourceFiles.filter((file) => !isPackageFile(file));
  const uses = createBuiltinUses(files, checker, listPackageWrites);
  const units = new Map<string, Set<ts.Node>>();
  const introduced = new Set<string>();

  const isPrimitive = (node: ts.Node) =>
    !isObjectLiteral(node) &&
    (ts.isStringLiteralLike(node) || isPrimitiveType(checker.getTypeAtLocation(node)));

  const isKnownCallee = (callee: ts.Expression): boolean => {
    if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) return true;
    if (!isMemberAccess(callee)) {
      return (
        ts.isIdentifier(callee) &&
        (callee.text === "Proxy" ||
          isOfProgram(callee, checker) ||
          getGlobalEffect(callee) === "none")
      );
    }
    const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee.argumentExpression;
    const holder = skipCasts(callee.expression);
    return (
      BUILTIN_METHODS.has(getName(name) ?? "") ||
      isOfProgram(name, checker) ||
      (CALLING_METHODS.has(getName(name) ?? "") && isKnownCallee(holder)) ||
      (ts.isIdentifier(holder) &&
        (holder.text === "console" ||
          isRunningObject(holder) ||
          getGlobalEffect(holder) === "none") &&
        !isOfProgram(holder, checker))
    );
  };

  const isWrapping = (node: ts.Node) => {
    if (!ts.isCallExpression(node) || node.arguments.length === 0) return false;
    const wrapper = skipCasts(node.expression);
    return (
      ts.isPropertyAccessExpression(wrapper) &&
      WRAPPING_METHODS.has(wrapper.name.text) &&
      isKnownCallee(skipCasts(node.arguments[0]))
    );
  };

  const isPassingOn = (node: ts.CallExpression | ts.NewExpression) => {
    const callee = skipCasts(node.expression);
    if (isWrapping(node) || isWrapping(callee) || isCallingPackage(callee, checker)) return true;
    if (ts.isIdentifier(callee)) {
      return SCHEDULERS.has(callee.text) || PASSING_CLASSES.has(callee.text);
    }
    if (!ts.isPropertyAccessExpression(callee)) return false;
    if (PASSING_CLASSES.has(callee.name.text)) return true;
    const holder = skipCasts(callee.expression);
    const isPromise =
      ts.isIdentifier(holder) && holder.text === "Promise" && !isOfProgram(holder, checker);
    return (isPromise ? PROMISE_MAKERS : PASSING_METHODS).has(callee.name.text);
  };

  const isReflecting = (node: ts.CallExpression | ts.NewExpression) => {
    const method = getReflected(node);
    if (method === undefined || node.arguments === undefined) return false;
    if (!RUNNING_METHODS.has(method)) {
      return READING_METHODS.has(method) && node.arguments.length < 3;
    }
    const run = node.arguments.length > 0 ? skipCasts(node.arguments[0]) : undefined;
    return (
      run !== undefined &&
      (isKnownCallee(run) ||
        (ts.isIdentifier(run) && isRunningObject(run)) ||
        (ts.isIdentifier(run) && PASSIVE_NAMES.has(run.text) && !isOfProgram(run, checker)))
    );
  };

  const isChangingPrivately = (node: ts.CallExpression | ts.NewExpression) => {
    const given = readCall(node)?.args.at(0);
    if (given === undefined || !uses.isChangingOwn(node)) return false;
    const target = skipCasts(given);
    const type = checker.getTypeAtLocation(target);
    const isUntyped = (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
    return !isUntyped || !uses.isFromCaller(target);
  };

  const listGiven = (node: ts.Node) =>
    (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
    !isChangingPrivately(node) &&
    !isReflecting(node) &&
    !isLocking(node, checker) &&
    !isKnownCallee(skipCasts(node.expression))
      ? (node.arguments ?? []).filter((argument) => !isPrimitive(argument))
      : [];

  const visitLater = (node: ts.Node, visit: (code: ts.Node) => void) => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) visit(node);
    else ts.forEachChild(node, (inner) => visitLater(inner, visit));
  };

  for (const file of files) {
    for (const node of listNodes(file, (inner) => getName(inner) !== undefined)) {
      const name = getName(node) ?? DEFAULT_NAME;
      if (isIntroducing(node)) introduced.add(name);
      units.set(name, (units.get(name) ?? new Set<ts.Node>()).add(getUnit(node)));
    }
  }
  const handing = files.flatMap((file) =>
    listNodes(file, (node) => listGiven(node).length > 0).filter(
      (node) => ts.isCallExpression(node) || ts.isNewExpression(node),
    ),
  );
  const given = handing.flatMap(listGiven);
  const isGivenChanged = handing.some((node) => !isPassingOn(node));

  let resolvedWrites: ResolvedWrites | undefined;

  return (part: ts.Node, options: ChangeSearchOptions) => {
    if (options.isAssumed) resolvedWrites ??= findResolvedWrites(files, checker, getConstantText);
    const resolved = options.isAssumed ? resolvedWrites : undefined;
    const reached = new Set<ts.Node>([part, ...given, ...(options.isWhole ? files : [])]);
    const names = new Set<string>();
    const run = new Set<ts.Node>([part]);

    const loadFile = (specifier: ts.Expression | undefined) => {
      const file = findProgramFile(specifier, checker);
      if (file === undefined || run.has(file)) return;
      run.add(file);
      reached.add(file);
      for (const statement of file.statements) {
        if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
          loadFile(statement.moduleSpecifier);
        }
      }
    };

    const reachCallers = (code: ts.Node) => {
      const name = getDeclaredName(code);
      if (name === undefined) reached.add(getUnit(code.parent));
      for (const unit of units.get(name ?? "") ?? []) {
        if (!isDeclaringOnly(unit, code)) reached.add(unit);
      }
    };

    const reachOwner = (node: ts.Node) => {
      const owner = ts.findAncestor(node, isOwner);
      if (owner === undefined || isReadingField(node)) return;
      if (ts.isClassLike(owner)) reached.add(owner);
      else reachCallers(owner);
      if (!isWritingField(node) && ts.isClassLike(owner.parent)) reached.add(owner.parent);
    };

    const reachNamed = (node: ts.Node, name: string) => {
      const isSettled =
        ts.isIdentifier(node) &&
        !isMemberAccess(node.parent) &&
        getOutermostCast(node) === node &&
        isPrimitive(node);
      if (names.has(name) || !introduced.has(name) || isSettled) return;
      names.add(name);
      for (const unit of units.get(name) ?? []) {
        reached.add(unit);
        if (ts.isParameter(unit)) reachCallers(unit.parent);
      }
    };

    const reach = (node: ts.Node) => {
      if (node.kind === ts.SyntaxKind.SuperKeyword) {
        const owner = ts.findAncestor(node, ts.isClassLike);
        for (const clause of owner?.heritageClauses ?? []) reached.add(clause);
      }
      if (
        node.kind === ts.SyntaxKind.ThisKeyword ||
        (ts.isIdentifier(node) && node.text === "arguments")
      ) {
        reachOwner(node);
      }
      if (node.kind === ts.SyntaxKind.ImportKeyword && ts.isCallExpression(node.parent)) {
        loadFile(node.parent.arguments[0]);
      }
      const name = getName(node);
      if (name !== undefined) reachNamed(node, name);
    };

    const changes = createChanges();
    const held = new Set<string>();
    for (const node of reached) {
      uses.addHeld(node, changes, held, resolved);
      visitLater(node, (code) => uses.addChanges(code, changes, resolved));
      for (const inner of listNodes(node, () => true)) {
        for (const key of uses.listLoadedWrites(inner, options.isFollowed)) {
          changes.builtins.add(key);
        }
        reach(inner);
      }
    }
    for (const code of run) uses.addChanges(code, changes, resolved);
    const isTaken = changes.builtins.delete(TAKEN_KEY);
    const isOwnTaken = changes.builtins.delete(OWN_TAKEN_KEY);
    const isUnclear = isTaken || isOwnTaken || held.size > 0;
    const isHeld =
      changes.builtins.delete(HELD_KEY) || (!options.isAssumed && (isOwnTaken || held.size > 0));
    if (isTaken && !options.isAssumed) changes.builtins.add(ANY_KEY);
    if (isHeld || (options.isAssumed && isUnclear)) {
      const written = createChanges(isHeld && isGivenChanged ? [ANY_KEY] : []);
      for (const code of run) uses.addWritten(code, written, resolved);
      for (const node of reached) {
        visitLater(node, (code) => uses.addWritten(code, written, resolved));
      }
      const isAddingAny = written.builtins.delete(ADDED_KEY);
      if (!isHeld) {
        const isChangingAny = written.builtins.delete(ANY_KEY) || isGivenChanged;
        for (const name of isChangingAny || isAddingAny ? held : []) {
          const host: unknown = Reflect.get(globalThis, name);
          if (!(host instanceof Object)) continue;
          addExtended(changes, host, [ANY_KEY, ANY_SYMBOL]);
          if (isChangingAny) addExtended(changes, host, listMembers(host));
        }
      }
      addChanges(changes, written);
    }
    if (changes.functions.delete(TAKEN_KEY) && !options.isAssumed) changes.functions.add(ANY_KEY);
    if (changes.builtins.has(ANY_KEY)) changes.functions.add(ANY_KEY);
    return changes;
  };
};
