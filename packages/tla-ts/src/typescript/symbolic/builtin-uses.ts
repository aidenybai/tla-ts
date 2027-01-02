import ts from "@typescript/typescript6";
import { createMakerFinder } from "./makers";
import { getValueSymbol } from "../../contracts/subject";
import { isNodeModule } from "../common-js";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";
import { isInTarget } from "../same/top-level";
import { isLocalsTypeNode } from "../spec/locals";
import { isLibraryNode, isOfProgram } from "./class-members";
import { getBase, getMemberEffect, isReturningOther } from "./known-effects";
import {
  getOutermostCast,
  isCalled,
  getWrittenTarget,
  isConst,
  isHelper,
  isHelperCall,
  isPropertyName,
} from "./read-state";
import {
  CALLING_METHODS,
  isKnownObjectCall,
  isMemberAccess,
  isPureObjectCall,
  findCall,
  readCall,
  isTakingAnyField,
  PURE_OBJECT_METHODS,
} from "./skipped-writes";
import type { PackageSearch } from "./package-writes";
import type { ResolvedWrite, ResolvedWrites } from "./resolved-writes";
import { addExtended, addMember, ANY_KEY, ANY_SYMBOL, type ChangedKeys, type Key } from "./values";

const HARMLESS_MODULES = new Set([
  "assert",
  "assert/strict",
  "async_hooks",
  "buffer",
  "child_process",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "dns/promises",
  "events",
  "fs",
  "fs/promises",
  "http",
  "http2",
  "https",
  "net",
  "os",
  "path",
  "path/posix",
  "path/win32",
  "perf_hooks",
  "querystring",
  "readline",
  "readline/promises",
  "stream",
  "stream/consumers",
  "stream/promises",
  "stream/web",
  "string_decoder",
  "timers",
  "timers/promises",
  "tls",
  "tty",
  "url",
  "util",
  "util/types",
  "v8",
  "worker_threads",
  "zlib",
]);

const HARMLESS_PROCESS_READS = new Set([
  "abort",
  "addListener",
  "addUncaughtExceptionCaptureCallback",
  "arch",
  "argv",
  "argv0",
  "availableMemory",
  "channel",
  "chdir",
  "connected",
  "constrainedMemory",
  "cpuUsage",
  "cwd",
  "debugPort",
  "disconnect",
  "emit",
  "emitWarning",
  "eventNames",
  "execArgv",
  "execPath",
  "exit",
  "exitCode",
  "getActiveResourcesInfo",
  "getBuiltinModule",
  "getMaxListeners",
  "getegid",
  "geteuid",
  "getgid",
  "getgroups",
  "getuid",
  "hasUncaughtExceptionCaptureCallback",
  "hrtime",
  "kill",
  "listenerCount",
  "listeners",
  "memoryUsage",
  "nextTick",
  "off",
  "on",
  "once",
  "pid",
  "platform",
  "ppid",
  "prependListener",
  "prependOnceListener",
  "rawListeners",
  "ref",
  "removeAllListeners",
  "removeListener",
  "resourceUsage",
  "send",
  "setMaxListeners",
  "setSourceMapsEnabled",
  "setUncaughtExceptionCaptureCallback",
  "setegid",
  "seteuid",
  "setgid",
  "setgroups",
  "setuid",
  "sourceMapsEnabled",
  "stderr",
  "stdin",
  "stdout",
  "threadCpuUsage",
  "title",
  "umask",
  "unref",
  "uptime",
  "version",
]);

const CONVERTERS = new Set(["BigInt", "Boolean", "Number", "String", "parseFloat", "parseInt"]);

const LISTING_METHODS = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "some",
]);

const REFLECTORS = new Set(["Object", "Reflect"]);

/** The methods of Reflect that only read. */
export const READING_METHODS = new Set([
  "get",
  "getOwnPropertyDescriptor",
  "getPrototypeOf",
  "has",
  "isExtensible",
  "ownKeys",
]);

const OBJECT_READERS = new Set(["create", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors"]);

/** The methods of Reflect that only run a function. */
export const RUNNING_METHODS = new Set(["apply", "construct"]);

const FINDING_NAMES = new Set([
  "Function",
  "__defineGetter__",
  "__defineSetter__",
  "eval",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "getPrototypeOf",
  "globalThis",
]);

const DESCRIBING_NAMES = new Set(["getOwnPropertyDescriptor", "getOwnPropertyDescriptors"]);

const MOVING_METHODS = new Set(["assign", "defineProperties", "defineProperty", "setPrototypeOf"]);

const OWN_METHODS = new Set([...MOVING_METHODS, "apply", "deleteProperty", "set"]);

const LOCKING_METHODS = new Set(["freeze", "preventExtensions", "seal"]);

const BROWSER_NAMES = new Set(["document", "history", "localStorage", "location"]);

const LINK_NAMES = new Set(["__proto__", "constructor", "prototype"]);

export type MemberAccess = ts.PropertyAccessExpression | ts.ElementAccessExpression;

const HELD_KINDS = ts.TypeFlags.Object | ts.TypeFlags.Any | ts.TypeFlags.Unknown;

const PROCESS_TABLES = new Set(["config", "env", "features", "release", "report", "versions"]);

const isPlainOfProcess = (key: string) =>
  key !== "getBuiltinModule" &&
  key !== "mainModule" &&
  (!(key in process) ||
    key in Object.prototype ||
    HARMLESS_PROCESS_READS.has(key) ||
    PROCESS_TABLES.has(key));

const isPlainKey = (node: MemberAccess, checker: ts.TypeChecker) => {
  if (!ts.isElementAccessExpression(node)) return false;
  const key = checker.getTypeAtLocation(node.argumentExpression);
  return (key.isUnion() ? key.types : [key]).every(
    (one) =>
      (one.flags & ts.TypeFlags.NumberLike) !== 0 ||
      (one.isStringLiteral() && isPlainOfProcess(one.value)),
  );
};

const LISTING_VALUES = new Set([
  "entries",
  "get",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "values",
]);

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

const CHECKS = new Set([ts.SyntaxKind.InKeyword, ts.SyntaxKind.InstanceOfKeyword]);

const PRIMITIVE_NAMES = new Set(["Infinity", "NaN", "undefined"]);

/** The names of JavaScript's own objects that change nothing when code holds them. */
export const PASSIVE_NAMES = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Date",
  "Error",
  "Intl",
  "JSON",
  "Map",
  "Math",
  "Number",
  "RangeError",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "SyntaxError",
  "TypeError",
  "WeakMap",
  "WeakSet",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
]);

const LIST_WRITERS = new Set([
  "copyWithin",
  "fill",
  "pop",
  "push",
  "reverse",
  "shift",
  "sort",
  "splice",
  "unshift",
]);

/** Stands for the keys that code writes through a value that may be one of JavaScript's own objects. */
export const HELD_KEY = Symbol("held key");

/** Stands for the keys that code may write through a value that it takes by an unknown key. */
export const TAKEN_KEY = Symbol("taken key");

/** Stands for the same keys where code takes the value from an object that it makes itself. */
export const OWN_TAKEN_KEY = Symbol("own taken key");

/** Stands for any key that code only adds to an object that lacks it. */
export const ADDED_KEY = Symbol("added key");

const getText = (name: ts.PropertyName) => {
  if (!ts.isComputedPropertyName(name)) return name.text;
  const key = skipCasts(name.expression);
  if (ts.isPropertyAccessExpression(key)) return key.name.text;
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : "";
};

/** Whether code only describes types here. */
export const isTypeOnly = (node: ts.Node) =>
  isLocalsTypeNode(node) ||
  ts.isTypeParameterDeclaration(node) ||
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node);

const isNamingOnly = (node: ts.Identifier) =>
  isPropertyName(node) ||
  ("name" in node.parent &&
    node.parent.name === node &&
    !ts.isShorthandPropertyAssignment(node.parent)) ||
  ts.isExportSpecifier(node.parent);

const isOnlyRead = (node: ts.Node) => {
  const read = node.parent;
  return (
    isCalled(node) ||
    ts.isTypeOfExpression(read) ||
    ts.isExpressionWithTypeArguments(read) ||
    ts.isExpressionStatement(read) ||
    (ts.isBinaryExpression(read) &&
      (COMPARISONS.has(read.operatorToken.kind) ||
        (read.right === node && CHECKS.has(read.operatorToken.kind))))
  );
};

const isMemberRead = (node: ts.Node) =>
  (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent)) &&
  node.parent.expression === node;

const isThisField = (node: ts.Expression) =>
  isMemberAccess(node) &&
  !(ts.isPropertyAccessExpression(node) && ts.isPrivateIdentifier(node.name)) &&
  skipCasts(node.expression).kind === ts.SyntaxKind.ThisKeyword;

const isWritingThis = (node: ts.Node): boolean => {
  const target = getWrittenTarget(node);
  return (
    (target !== undefined && isThisField(target)) ||
    (ts.isPropertyDeclaration(node) && !ts.isPrivateIdentifier(node.name)) ||
    (ts.isParameter(node) && ts.isParameterPropertyDeclaration(node, node.parent)) ||
    ts.forEachChild(node, isWritingThis) === true
  );
};

const getFieldKey = (member: ts.ClassElement) =>
  ts.isPropertyDeclaration(member) &&
  ts.isIdentifier(member.name) &&
  (member.initializer === undefined || !isWritingThis(member.initializer))
    ? member.name.text
    : ANY_KEY;

const getKeyText = (node: MemberAccess) =>
  ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : undefined;

const getClass = (node: ts.Expression, checker: ts.TypeChecker) => {
  const declaration = getValueSymbol(checker, node)?.valueDeclaration;
  if (declaration === undefined || ts.isClassDeclaration(declaration)) return declaration;
  const value =
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer !== undefined &&
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0
      ? skipCasts(declaration.initializer)
      : undefined;
  return value !== undefined && ts.isClassExpression(value) ? value : undefined;
};

const isAboveOther = (node: ts.ClassLikeDeclaration, checker: ts.TypeChecker) => {
  const seen = new Set<ts.Node>();
  for (let base = getBase(node); base !== undefined;) {
    if (isCallingPackage(base, checker)) return false;
    if (ts.isIdentifier(base) && !isOfProgram(base, checker)) {
      return typeof Reflect.get(globalThis, base.text) !== "function";
    }
    const above = ts.isIdentifier(base) ? getClass(base, checker) : undefined;
    if (above === undefined || !ts.isClassLike(above) || seen.has(above)) return true;
    if (isReturningOther(above)) return true;
    seen.add(above);
    base = getBase(above);
  }
  return false;
};

/** Gets the name under which the program declares a function or a class. */
export const getDeclaredName = (code: ts.Node) => {
  const owner = ts.isConstructorDeclaration(code) ? code.parent : code;
  if ((ts.isFunctionLike(owner) || ts.isClassLike(owner)) && owner.name !== undefined) {
    return getText(owner.name);
  }
  const holder = getOutermostCast(owner).parent;
  return (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder)) &&
    !ts.isObjectBindingPattern(holder.name) &&
    !ts.isArrayBindingPattern(holder.name)
    ? getText(holder.name)
    : undefined;
};

const listWriters = (files: readonly ts.SourceFile[]) => {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    const isWriter =
      (ts.isMethodDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node)) &&
      isWritingThis(node);
    if (isWriter) names.add(getDeclaredName(node) ?? "");
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  return names;
};

const isName = (node: ts.Node) =>
  ts.isMemberName(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node);

const isRunOnThis = (method: ts.Node) => {
  const value = getOutermostCast(method);
  const user = value.parent;
  if (!isMemberAccess(user) || user.expression !== value) return false;
  const run = getOutermostCast(user).parent;
  return (
    CALLING_METHODS.has(getKeyText(user) ?? "") &&
    ts.isCallExpression(run) &&
    run.arguments.length > 0 &&
    skipCasts(run.expression) === user &&
    skipCasts(run.arguments[0]).kind === ts.SyntaxKind.ThisKeyword
  );
};

const isTakingWriter = (name: ts.Node) => {
  const key =
    ts.isPropertyAccessExpression(name.parent) &&
    ts.isIdentifier(name.parent.expression) &&
    name.parent.expression.text === "Symbol"
      ? name.parent
      : name;
  const holder = key.parent;
  if (ts.isComputedPropertyName(holder) || ("name" in holder && holder.name === key)) {
    return isMemberAccess(holder) && !isCalled(getOutermostCast(holder)) && !isRunOnThis(holder);
  }
  return !(
    isCalled(getOutermostCast(key)) ||
    (isMemberAccess(holder) && getKeyText(holder) === "prototype") ||
    ((ts.isPropertyAccessExpression(holder) || ts.isElementAccessExpression(holder)) &&
      isCalled(getOutermostCast(holder)))
  );
};

const isHarmlessModule = (name: ts.Expression | undefined) =>
  name !== undefined &&
  ts.isStringLiteralLike(name) &&
  HARMLESS_MODULES.has(name.text.replace(/^node:/, ""));

/** Finds the file of the program that a module specifier names. */
export const findProgramFile = (specifier: ts.Expression | undefined, checker: ts.TypeChecker) => {
  if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return undefined;
  const file = checker.getSymbolAtLocation(specifier)?.valueDeclaration;
  return file !== undefined &&
    ts.isSourceFile(file) &&
    !file.isDeclarationFile &&
    !isPackageFile(file)
    ? file
    : undefined;
};

/** Whether a file belongs to a package that the program installs. */
export const isPackageFile = (file: ts.SourceFile) =>
  file.fileName.includes("/node_modules/") &&
  !file.fileName.includes("/node_modules/@types/node/") &&
  !isLibraryNode(file);

const getCalledName = (callee: ts.Expression): ts.Node =>
  ts.isPropertyAccessExpression(callee) ? callee.name : callee;

const isPackageSpecifier = (specifier: ts.Expression | undefined, checker: ts.TypeChecker) =>
  specifier !== undefined &&
  ts.isStringLiteral(specifier) &&
  specifier.text !== "tla" &&
  !isNodeModule(specifier.text) &&
  findProgramFile(specifier, checker) === undefined;

const isOfPackage = (name: ts.Node, checker: ts.TypeChecker) => {
  for (const declaration of checker.getSymbolAtLocation(name)?.declarations ?? []) {
    const specifier = ts.findAncestor(declaration, ts.isImportDeclaration)?.moduleSpecifier;
    if (isPackageFile(declaration.getSourceFile()) || isPackageSpecifier(specifier, checker)) {
      return true;
    }
  }
  return false;
};

/** Whether a call runs code of a package. */
export const isCallingPackage = (callee: ts.Expression, checker: ts.TypeChecker): boolean => {
  let called = skipCasts(callee);
  while (!isOfPackage(getCalledName(called), checker)) {
    if (!isMemberAccess(called) && !ts.isCallExpression(called) && !ts.isNewExpression(called)) {
      return false;
    }
    called = skipCasts(called.expression);
  }
  return true;
};

const isHandedToPackage = (node: ts.Node, checker: ts.TypeChecker): boolean => {
  let current = node;
  for (;;) {
    const value = getOutermostCast(current);
    const holder = value.parent;
    if (ts.isCallExpression(holder) || ts.isNewExpression(holder)) {
      return holder.expression !== value && isCallingPackage(holder.expression, checker);
    }
    const isWithin =
      ts.isArrayLiteralExpression(holder) ||
      ts.isPropertyAssignment(holder) ||
      ts.isShorthandPropertyAssignment(holder) ||
      ts.isObjectLiteralExpression(holder);
    if (!isWithin) return false;
    current = holder;
  }
};

const isLoadingOther = (node: ts.CallExpression, checker: ts.TypeChecker) =>
  node.expression.kind === ts.SyntaxKind.ImportKeyword &&
  !isHarmlessModule(node.arguments[0]) &&
  findProgramFile(node.arguments[0], checker) === undefined;

const isProcessModule = (name: ts.Expression) =>
  ts.isStringLiteralLike(name) && ["node:process", "process"].includes(name.text);

const getImport = (node: ts.Identifier, checker: ts.TypeChecker) => {
  const declaration = checker.getSymbolAtLocation(node)?.declarations?.[0];
  if (declaration === undefined) return undefined;
  const specifier = ts.findAncestor(declaration, ts.isImportDeclaration)?.moduleSpecifier;
  if (specifier === undefined || !(isHarmlessModule(specifier) || isProcessModule(specifier))) {
    return undefined;
  }
  const name = ts.isImportSpecifier(declaration)
    ? (declaration.propertyName ?? declaration.name).text
    : "default";
  const host: unknown = process.getBuiltinModule(specifier.getText().slice(1, -1));
  return { isProcess: isProcessModule(specifier), host, name };
};

interface GlobalUse {
  node: ts.Identifier | MemberAccess;
  name: string;
}

type Import = NonNullable<ReturnType<typeof getImport>>;

const isProcessImport = (found: Import | undefined) =>
  found?.isProcess === true && found.name === "default";

const isPrimitiveMember = (host: unknown, key: string) => {
  if ((typeof host !== "object" && typeof host !== "function") || host === null) return false;
  const value: unknown = key in host ? Reflect.get(host, key) : host;
  return (typeof value !== "object" && typeof value !== "function") || value === null;
};

const isHarmlessImport = (found: Import, member: MemberAccess | undefined) => {
  if (found.isProcess) {
    const isTable = PROCESS_TABLES.has(found.name) && member !== undefined;
    return HARMLESS_PROCESS_READS.has(found.name) || isTable;
  }
  if (member === undefined) return isPrimitiveMember(found.host, found.name);
  const value = getOutermostCast(member);
  const holder: unknown =
    found.name === "default" ? found.host : Reflect.get(Object(found.host), found.name);
  return (
    isOnlyRead(value) || isMemberRead(value) || isPrimitiveMember(holder, getKeyText(member) ?? "")
  );
};

const isPromisified = (value: ts.Node, checker: ts.TypeChecker) => {
  if (!ts.isCallExpression(value.parent)) return false;
  const callee = value.parent.expression;
  const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
  const holder = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
  return (
    ts.isIdentifier(name) &&
    name.text === "promisify" &&
    ts.isIdentifier(holder) &&
    getImport(holder, checker) !== undefined
  );
};

const NAMING_FIELDS = new Set(["length", "name"]);

const isInherited = (key: string, host: object) =>
  typeof host === "function" && key in Function.prototype && !NAMING_FIELDS.has(key);

const isHarmlessMember = (
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  name: string,
  checker: ts.TypeChecker,
) => {
  const key = getKeyText(node);
  const member = getOutermostCast(node);
  if (key === undefined) return false;
  if (name === "process") {
    if (key === "getBuiltinModule") {
      return (
        isCalled(member) &&
        ts.isCallExpression(member.parent) &&
        isHarmlessModule(member.parent.arguments[0])
      );
    }
    return HARMLESS_PROCESS_READS.has(key) || (PROCESS_TABLES.has(key) && isMemberRead(member));
  }
  if (BROWSER_NAMES.has(name)) return isOnlyRead(member) || isMemberRead(member);
  const host: unknown = Reflect.get(globalThis, name);
  const isKnown =
    host !== globalThis &&
    (typeof host === "function" || (typeof host === "object" && host !== null)) &&
    key in host &&
    !isInherited(key, host);
  if (!isKnown) return false;
  if (isOnlyRead(member) || isMemberRead(member) || isPrimitiveMember(host, key)) return true;
  const type = checker.getTypeAtLocation(node);
  return type.getCallSignatures().length > 0 || (type.flags & HELD_KINDS) === 0;
};

const isConverting = (node: ts.Node, name: string) =>
  CONVERTERS.has(name) &&
  ts.isCallExpression(node.parent) &&
  node.parent.arguments[0] === node &&
  ts.isPropertyAccessExpression(node.parent.expression) &&
  LISTING_METHODS.has(node.parent.expression.name.text);

const isOnlyCompared = (node: ts.Node) => {
  const value = getOutermostCast(node);
  return isOnlyRead(value) && !isCalled(value);
};

const getConstantText = (node: ts.Expression, checker: ts.TypeChecker) => {
  const declaration = ts.isIdentifier(node)
    ? getValueSymbol(checker, node)?.valueDeclaration
    : undefined;
  const isKnown =
    declaration !== undefined && ts.isVariableDeclaration(declaration) && isConst(declaration);
  const value = isKnown && declaration.initializer ? skipCasts(declaration.initializer) : undefined;
  return value !== undefined && ts.isStringLiteralLike(value) ? value.text : undefined;
};

const getWrittenKey = (node: MemberAccess, checker: ts.TypeChecker) => {
  const key = getKeyText(node);
  if (key !== undefined || !ts.isElementAccessExpression(node)) return key ?? ANY_KEY;
  const named = getConstantText(node.argumentExpression, checker);
  if (named !== undefined) return named;
  const type = checker.getTypeAtLocation(node.argumentExpression);
  return (type.flags & ts.TypeFlags.ESSymbolLike) === 0 ? ANY_KEY : ANY_SYMBOL;
};

const listLiteralKeys = (node: ts.Expression) => {
  const literal = skipCasts(node);
  if (!ts.isObjectLiteralExpression(literal)) return undefined;
  const keys = literal.properties.map((property) =>
    property.name === undefined || ts.isComputedPropertyName(property.name)
      ? "__proto__"
      : property.name.text,
  );
  return keys.includes("__proto__") ? undefined : keys;
};

const listDefinedKeys = (holder: ts.Node, checker: ts.TypeChecker): readonly Key[] | undefined => {
  const call = holder.parent;
  if (!ts.isCallExpression(call) || call.arguments[0] !== holder) return undefined;
  const define = call.expression;
  const isOfObject =
    ts.isPropertyAccessExpression(define) &&
    ts.isIdentifier(define.expression) &&
    define.expression.text === "Object" &&
    !isOfProgram(define.expression, checker);
  if (!isOfObject) return undefined;
  const key = call.arguments[1];
  if (define.name.text === "assign" && call.arguments.length === 2) return listLiteralKeys(key);
  return define.name.text === "defineProperty" &&
    call.arguments.length === 3 &&
    ts.isStringLiteralLike(key)
    ? [key.text]
    : undefined;
};

const listWrittenKeys = (
  holder: ts.Identifier | MemberAccess,
  checker: ts.TypeChecker,
): readonly Key[] | undefined => {
  let key: Key = ts.isIdentifier(holder) ? holder.text : getWrittenKey(holder, checker);
  let value = getOutermostCast(holder);
  while (isMemberAccess(value.parent) && value.parent.expression === value) {
    key = getWrittenKey(value.parent, checker);
    value = getOutermostCast(value.parent);
  }
  return isInTarget(value) || ts.isDeleteExpression(value.parent)
    ? [key]
    : listDefinedKeys(value, checker);
};

const isMadeHere = (node: ts.Expression): boolean => {
  const value = skipCasts(node);
  return (
    ts.isObjectLiteralExpression(value) ||
    ts.isArrayLiteralExpression(value) ||
    ts.isRegularExpressionLiteral(value) ||
    ts.isArrowFunction(value) ||
    ts.isFunctionExpression(value)
  );
};

const isLocking = (node: ts.Node, checker: ts.TypeChecker): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.expression.getText() === "Object" &&
  !isOfProgram(node.expression.expression, checker) &&
  LOCKING_METHODS.has(node.expression.name.text) &&
  node.arguments.length === 1;

const getLocked = (value: ts.Expression, checker: ts.TypeChecker) =>
  isLocking(value, checker) ? skipCasts(value.arguments[0]) : value;

const isMakingOwn = (maker: ts.Expression, checker: ts.TypeChecker) => {
  if (!ts.isIdentifier(maker)) return false;
  if (!isOfProgram(maker, checker)) return PASSIVE_NAMES.has(maker.text);
  const made = getClass(maker, checker);
  return (
    made !== undefined &&
    ts.isClassLike(made) &&
    !isReturningOther(made) &&
    !isAboveOther(made, checker)
  );
};

const isLiteral = (node: ts.Expression, checker: ts.TypeChecker) => {
  const declaration = getValueSymbol(checker, node)?.valueDeclaration;
  if (
    declaration === undefined ||
    !ts.isVariableDeclaration(declaration) ||
    declaration.initializer === undefined ||
    !isConst(declaration)
  ) {
    return false;
  }
  const value = getLocked(skipCasts(declaration.initializer), checker);
  return (
    ts.isObjectLiteralExpression(value) ||
    ts.isArrayLiteralExpression(value) ||
    ts.isRegularExpressionLiteral(value) ||
    (ts.isNewExpression(value) && isMakingOwn(value.expression, checker))
  );
};

const isMadeByProgram = (node: ts.Node, checker: ts.TypeChecker) => {
  const declaration = getValueSymbol(checker, node)?.valueDeclaration;
  return (
    declaration !== undefined &&
    (ts.isClassDeclaration(declaration) || ts.isFunctionDeclaration(declaration)) &&
    isOfProgram(node, checker)
  );
};

const isMaybeFunction = (node: ts.Expression, checker: ts.TypeChecker) => {
  const value = skipCasts(node);
  if (isMemberAccess(value) && getKeyText(value) === "prototype") return true;
  const type = checker.getTypeAtLocation(value);
  return (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
    ? !isLiteral(value, checker)
    : (type.isUnion() ? type.types : [type]).some(
        (part) => part.getCallSignatures().length + part.getConstructSignatures().length > 0,
      );
};

const NAMING_METHODS = new Set(["defineProperty", "deleteProperty", "set"]);

const getReflectedKey = (node: ts.Node) => {
  if (!ts.isCallExpression(node) || !NAMING_METHODS.has(getReflected(node) ?? "")) return undefined;
  if (node.arguments.length < 2 || node.arguments.some(ts.isSpreadElement)) return undefined;
  const key = node.arguments[1];
  return ts.isStringLiteralLike(key) ? key.text : ANY_KEY;
};

const isRelinking = (node: ts.Node) =>
  ts.isCallExpression(node) &&
  isMemberAccess(node.expression) &&
  getKeyText(node.expression) === "setPrototypeOf";

interface FunctionWrite {
  holder?: ts.Expression;
  keys: readonly Key[];
}

const findFunctionWrite = (node: ts.Node, checker: ts.TypeChecker): FunctionWrite | undefined => {
  if (ts.isIdentifier(node)) {
    return isInTarget(getOutermostCast(node)) && isMadeByProgram(node, checker)
      ? { keys: [ANY_KEY] }
      : undefined;
  }
  if (isMemberAccess(node)) {
    const value = getOutermostCast(node);
    const isWritten = isInTarget(value) || ts.isDeleteExpression(value.parent);
    return isWritten && isMaybeFunction(node.expression, checker)
      ? { holder: node.expression, keys: [getWrittenKey(node, checker)] }
      : undefined;
  }
  if (!ts.isCallExpression(node)) return undefined;
  const reflected = getReflectedKey(node);
  if (reflected !== undefined) {
    const holder = node.arguments[3] ?? node.arguments[0];
    return isMaybeFunction(holder, checker) ? { holder, keys: [reflected] } : undefined;
  }
  const isMoving =
    ts.isPropertyAccessExpression(node.expression) &&
    MOVING_METHODS.has(node.expression.name.text) &&
    node.arguments.length > 0 &&
    isMaybeFunction(node.arguments[0], checker);
  return isMoving
    ? { holder: node.arguments[0], keys: listDefinedKeys(node.arguments[0], checker) ?? [ANY_KEY] }
    : undefined;
};

const isInUnnamed = (node: ts.Node) => {
  const owner = ts.findAncestor(
    node,
    (outer) => ts.isClassLike(outer) || (ts.isFunctionLike(outer) && !ts.isArrowFunction(outer)),
  );
  return owner !== undefined && ts.isFunctionExpression(owner) && !getDeclaredName(owner);
};

const isKnownKey = (type: ts.Type) =>
  type.isStringLiteral()
    ? !LINK_NAMES.has(type.value)
    : (type.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.ESSymbolLike)) !== 0;

const findAssignedBefore = (node: ts.Expression, checker: ts.TypeChecker) => {
  const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
  const isBefore =
    declaration !== undefined &&
    declaration.getSourceFile() === node.getSourceFile() &&
    declaration.end <= node.pos;
  return isBefore && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
};

const isUnknownKey = (node: ts.Expression, checker: ts.TypeChecker) => {
  let value: ts.Expression | undefined = node;
  while (value !== undefined) {
    const key: ts.Expression = skipCasts(value);
    if (ts.isStringLiteralLike(key)) return false;
    const type = checker.getTypeAtLocation(key);
    if (!(type.isUnion() ? type.types.every(isKnownKey) : isKnownKey(type))) return true;
    value = findAssignedBefore(key, checker);
  }
  return false;
};

const isPlainOwn = (node: ts.Expression, checker: ts.TypeChecker) => {
  const value = getLocked(skipCasts(node), checker);
  return isLiteral(value, checker) || (isMadeHere(value) && !ts.isFunctionLike(value));
};

const DEFAULTING_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

const isGivingBefore = (target: ts.Node) =>
  ts.isBinaryExpression(target.parent) &&
  target.parent.left === target &&
  DEFAULTING_OPERATORS.has(target.parent.operatorToken.kind);

const CLASS_LINKS = new Set(["__proto__", "constructor", "getPrototypeOf", "prototype"]);

const isGettingPrototype = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  isMemberAccess(node.expression) &&
  getKeyText(node.expression) === "getPrototypeOf" &&
  node.arguments.length > 0;

const getRoot = (node: ts.Expression) => {
  let root = skipCasts(node);
  while (isMemberAccess(root) || isGettingPrototype(root)) {
    root = skipCasts(isMemberAccess(root) ? root.expression : root.arguments[0]);
  }
  return root;
};

const isOfParameter = (node: ts.Expression, checker: ts.TypeChecker) => {
  const declaration = getValueSymbol(checker, getRoot(node))?.valueDeclaration;
  return declaration !== undefined && ts.isParameter(declaration);
};

const isOfLanguage = (node: ts.Expression, checker: ts.TypeChecker) => {
  const root = getRoot(node);
  return (
    isMadeHere(root) ||
    isLiteral(root, checker) ||
    (ts.isIdentifier(root) && !isOfProgram(root, checker))
  );
};

const findSource = (declaration: ts.Declaration) => {
  const variable = ts.findAncestor(declaration, ts.isVariableDeclaration);
  const loop = variable?.parent.parent;
  return loop !== undefined && ts.isForOfStatement(loop) ? loop.expression : variable?.initializer;
};

const isNamingClass = (holder: ts.Expression, checker: ts.TypeChecker) => {
  const sources = new Set<ts.Node>([holder]);
  const visit = (node: ts.Node): boolean => {
    if (isTypeOnly(node) || ts.isFunctionLike(node) || ts.isNewExpression(node)) return false;
    if (isMemberAccess(node) && isOfParameter(node, checker)) return false;
    if (ts.isClassLike(node) || (isName(node) && CLASS_LINKS.has(node.text))) return true;
    if (ts.isConditionalExpression(node)) return visit(node.whenTrue) || visit(node.whenFalse);
    if (ts.isIdentifier(node)) {
      const declaration = getValueSymbol(checker, node)?.valueDeclaration;
      if (declaration !== undefined && ts.isClassLike(declaration)) return true;
      const isOfVariable =
        declaration !== undefined &&
        (ts.isVariableDeclaration(declaration) || ts.isBindingElement(declaration));
      const source = isOfVariable ? findSource(declaration) : undefined;
      if (source !== undefined) sources.add(source);
    }
    return ts.forEachChild(node, visit) ?? false;
  };
  for (const source of sources) if (visit(source)) return true;
  return false;
};

/** Gets the method of Reflect that a call runs. */
export const getReflected = (node: ts.Node) =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "Reflect"
    ? node.expression.name.text
    : undefined;

const findTakenKey = (node: ts.Node, checker: ts.TypeChecker) => {
  if (ts.isElementAccessExpression(node)) {
    const isTaking =
      isUnknownKey(node.argumentExpression, checker) &&
      (!isInTarget(getOutermostCast(node)) || isGivingBefore(getOutermostCast(node))) &&
      !isPrimitiveType(checker.getTypeAtLocation(node));
    if (!isTaking) return undefined;
    return isPlainOwn(node.expression, checker) ? OWN_TAKEN_KEY : TAKEN_KEY;
  }
  if (ts.isCallExpression(node) && getReflected(node) === "get") {
    const isKnown =
      node.arguments.length > 1 &&
      !node.arguments.some(ts.isSpreadElement) &&
      !isUnknownKey(node.arguments[1], checker);
    if (isKnown) return undefined;
    return node.arguments.length > 1 && isPlainOwn(node.arguments[0], checker)
      ? OWN_TAKEN_KEY
      : TAKEN_KEY;
  }
  return isTakingAnyField(node) ? TAKEN_KEY : undefined;
};

const addNamed = (keys: readonly Key[], changes: ChangedKeys): readonly Key[] => {
  if (keys.includes(ANY_KEY)) return [ANY_KEY];
  for (const key of keys) changes.named.add(key);
  return [];
};

/** Whether code runs Object as a function, which gives its argument back. */
export const isRunningObject = (node: ts.Identifier) => {
  const callee = getOutermostCast(node);
  const user = callee.parent;
  return (
    node.text === "Object" &&
    (isCalled(callee) ||
      (isMemberAccess(user) && CALLING_METHODS.has(getKeyText(user) ?? "") && isCalled(user)) ||
      (ts.isCallExpression(user) &&
        user.arguments[0] === callee &&
        RUNNING_METHODS.has(getReflected(user) ?? "")))
  );
};

const isReadingNaming = (node: ts.Node) => {
  const read = getOutermostCast(node).parent;
  return (
    isMemberAccess(read) &&
    NAMING_FIELDS.has(getKeyText(read) ?? "") &&
    !isInTarget(getOutermostCast(read)) &&
    !ts.isDeleteExpression(getOutermostCast(read).parent)
  );
};

const isOnlyReading = (node: ts.Identifier) => {
  const isReadingMember =
    isMemberAccess(node.parent) && (isReadingNaming(node.parent) || isOnlyCompared(node.parent));
  if (isReadingMember || isRunningObject(node)) return true;
  const key = isMemberAccess(node.parent) ? (getKeyText(node.parent) ?? "") : "";
  if (key === "getPrototypeOf" || key === "prototype" || key === "name") return true;
  if (!isCalled(node.parent)) return false;
  return node.text === "Reflect"
    ? READING_METHODS.has(key) || RUNNING_METHODS.has(key)
    : OBJECT_READERS.has(key);
};

/** Lists the members of one of JavaScript's own objects that code may replace. */
export const listMembers = (host: object): readonly Key[] =>
  Reflect.ownKeys(host).filter(
    (key) => Reflect.getOwnPropertyDescriptor(host, key)?.configurable === true,
  );

const addHostWrite = (host: object, write: ResolvedWrite, changes: ChangedKeys) => {
  const added = write.keys.filter((key) => !write.isAdding || !Object.hasOwn(host, key));
  addExtended(changes, host, added);
  if (!write.isAdding && added.includes(ANY_KEY)) addExtended(changes, host, listMembers(host));
};

const isOfOwnGlobal = (node: ts.Node) => {
  const access = getOutermostCast(node).parent;
  const key = isMemberAccess(access) ? getKeyText(access) : undefined;
  return key !== undefined && !(key in globalThis);
};

const findPrototypeKey = (node: ts.Node, checker: ts.TypeChecker) => {
  const call = getOutermostCast(node.parent).parent;
  return !isGettingPrototype(call) || isOfLanguage(call, checker) ? HELD_KEY : OWN_TAKEN_KEY;
};

const isReadingGlobal = (node: ts.Node) => {
  const holder = getOutermostCast(node);
  return (
    ts.isElementAccessExpression(holder.parent) &&
    holder.parent.expression === holder &&
    getKeyText(holder.parent) === undefined &&
    !isInTarget(getOutermostCast(holder.parent))
  );
};

const findFoundKey = (node: ts.Node & { text: string }, checker: ts.TypeChecker) => {
  if (node.text === "getPrototypeOf") return findPrototypeKey(node, checker);
  const access = node.parent;
  if (node.text === "Function" && isMemberAccess(access) && getKeyText(access) === "prototype") {
    return undefined;
  }
  const call = access.parent;
  if (isReadingGlobal(node)) return TAKEN_KEY;
  if (!isMemberAccess(access) || !ts.isCallExpression(call) || call.expression !== access) {
    return ANY_KEY;
  }
  if (!DESCRIBING_NAMES.has(node.text)) return ANY_KEY;
  const isHolding =
    node.text === "getOwnPropertyDescriptor"
      ? call.arguments.length === 2 && !isUnknownKey(call.arguments[1], checker)
      : call.arguments.length === 1 && isPlainOwn(call.arguments[0], checker);
  return isHolding ? HELD_KEY : TAKEN_KEY;
};

const isWritingList = (node: MemberAccess) =>
  LIST_WRITERS.has(getKeyText(node) ?? "") || getMemberEffect(node) === "unknown";

const isGivingBack = (value: ts.Node) =>
  ts.isCallExpression(value.parent) && !isOnlyRead(getOutermostCast(value.parent));

const isObjectReader = (node: ts.Identifier) =>
  isMemberAccess(node.parent) &&
  node.parent.expression === node &&
  isCalled(node.parent) &&
  PURE_OBJECT_METHODS.has(getKeyText(node.parent) ?? "");

const readNames = (files: readonly ts.SourceFile[]) => {
  const counts = new Map<string, number>();
  const readers = new Map<string, number>();
  const assigned = new Set<string>();
  const visit = (node: ts.Node) => {
    if (isTypeOnly(node) || isHelper(node) || isHelperCall(node)) return;
    if (isName(node)) counts.set(node.text, (counts.get(node.text) ?? 0) + 1);
    if (ts.isIdentifier(node) && isInTarget(node)) assigned.add(node.text);
    if (ts.isIdentifier(node) && isObjectReader(node)) {
      readers.set(node.text, (readers.get(node.text) ?? 0) + 1);
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  return { counts, readers, assigned };
};

/** Creates the checks how code uses JavaScript's own objects. */
export const createBuiltinUses = (
  files: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
  listPackageWrites: PackageSearch["listWrites"],
) => {
  const writers = listWriters(files);
  const names = readNames(files);
  const findMaker = createMakerFinder(
    files,
    checker,
    (node) => findTakenKey(node, checker) !== undefined,
  );

  const addFunctionWrite = (write: FunctionWrite, changes: ChangedKeys) => {
    const isLinking = write.keys.some((key) => key === "__proto__" || key === "prototype");
    const made = write.holder === undefined || isLinking ? undefined : findMaker(write.holder);
    for (const key of write.keys) {
      if (made === undefined) {
        const isUnclear =
          key === ANY_KEY && write.holder !== undefined && !isNamingClass(write.holder, checker);
        changes.functions.add(isUnclear ? TAKEN_KEY : key);
      } else if (made.kind === "function") addMember(changes, made.node, key);
    }
  };

  const isFromCaller = (node: ts.Node): boolean => {
    const declaration = getValueSymbol(checker, node)?.valueDeclaration;
    if (declaration === undefined) return false;
    if (!ts.isParameter(declaration)) {
      const isEarlier =
        declaration.getSourceFile() === node.getSourceFile() && declaration.end <= node.pos;
      const source =
        isEarlier && ts.isVariableDeclaration(declaration) && isConst(declaration)
          ? declaration.initializer
          : undefined;
      return source !== undefined && isFromCaller(skipCasts(source));
    }
    const name = getDeclaredName(declaration.parent);
    return (
      ts.isIdentifier(node) &&
      declaration.initializer === undefined &&
      declaration.dotDotDotToken === undefined &&
      name !== undefined &&
      names.counts.get(name) === 1 &&
      !names.assigned.has(node.text)
    );
  };

  const isOwnTarget = (node: ts.Expression) =>
    isMadeHere(node) ||
    isLiteral(node, checker) ||
    (ts.isNewExpression(node) && isMakingOwn(node.expression, checker)) ||
    isFromCaller(node);

  const isChangingOwn = (node: ts.Node | undefined) => {
    const call = node && readCall(node);
    return (
      call !== undefined &&
      ts.isPropertyAccessExpression(call.method) &&
      ts.isIdentifier(call.method.expression) &&
      REFLECTORS.has(call.method.expression.text) &&
      OWN_METHODS.has(call.method.name.text) &&
      call.args.length > 0 &&
      !(call.method.name.text === "set" && call.args.length !== 3) &&
      isOwnTarget(skipCasts(call.args[0]))
    );
  };

  const listLinkChanges = (name: ts.Node): readonly Key[] => {
    const access = name.parent;
    if (isChangingOwn(access)) return [];
    if (!isMemberAccess(access) || access.expression === name) {
      const isDefining = "name" in access && access.name === name && !ts.isBindingElement(access);
      if (isDefining) return [];
      const variable = ts.isBindingElement(access)
        ? ts.findAncestor(access, ts.isVariableDeclaration)
        : undefined;
      const isOfBuiltin =
        variable?.initializer !== undefined && isOfLanguage(variable.initializer, checker);
      return [isOfBuiltin ? ANY_KEY : TAKEN_KEY];
    }
    const changed = listWrittenKeys(access, checker);
    if (changed !== undefined) {
      const holder = skipCasts(access.expression);
      const isOwn =
        (getKeyText(access) === "prototype" && isMadeByProgram(holder, checker)) ||
        (changed.includes("__proto__") && (isFromCaller(holder) || isLiteral(holder, checker)));
      if (isOwn) return [];
      const isOfAny = changed.includes("__proto__") || changed.includes(ANY_KEY);
      if (!isOfAny) return changed;
      return [isOfParameter(holder, checker) ? TAKEN_KEY : ANY_KEY];
    }
    const held = getOutermostCast(access);
    if (isMemberRead(held) || isOnlyCompared(access)) return [];
    const isOfBuiltin = isOfLanguage(access.expression, checker);
    if (getKeyText(access) !== "constructor") return [isOfBuiltin ? HELD_KEY : OWN_TAKEN_KEY];
    const isRun = ts.isCallExpression(held.parent) && held.parent.expression === held;
    return [isOfBuiltin || isRun ? ANY_KEY : TAKEN_KEY];
  };

  const isImportingOther = (node: ts.ImportDeclaration | ts.ExportDeclaration) => {
    const specifier = node.moduleSpecifier;
    const isType = ts.isImportDeclaration(node)
      ? node.importClause?.isTypeOnly === true
      : node.isTypeOnly;
    if (
      isType ||
      specifier === undefined ||
      !ts.isStringLiteral(specifier) ||
      specifier.text === "tla" ||
      isHarmlessModule(specifier)
    ) {
      return false;
    }
    if (isProcessModule(specifier) && ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings;
      return (
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        !bindings.elements.every((element) => {
          const key = (element.propertyName ?? element.name).text;
          return HARMLESS_PROCESS_READS.has(key)
            ? key !== "getBuiltinModule"
            : key === "default" || PROCESS_TABLES.has(key);
        })
      );
    }
    return findProgramFile(specifier, checker) === undefined;
  };

  const isWholeGlobal = (node: ts.Node): boolean => {
    const visited = new Set<ts.Node>();
    let current = node;
    for (;;) {
      if (!ts.isIdentifier(current)) return false;
      if (!isOfProgram(current, checker)) return current.text === "globalThis";
      const declaration = getValueSymbol(checker, current)?.valueDeclaration;
      const value =
        declaration !== undefined && ts.isVariableDeclaration(declaration) && isConst(declaration)
          ? declaration.initializer
          : undefined;
      if (value === undefined || visited.has(value)) return false;
      visited.add(value);
      current = skipCasts(value);
    }
  };

  const findGlobal = (node: ts.Identifier): GlobalUse | undefined => {
    if (isNamingOnly(node)) return undefined;
    if (!isWholeGlobal(node)) return isGlobal(node) ? { node, name: node.text } : undefined;
    const value = getOutermostCast(node);
    const holder = value.parent;
    if (ts.isVariableDeclaration(holder) && isConst(holder) && ts.isIdentifier(holder.name)) {
      return undefined;
    }
    const key =
      isMemberAccess(holder) && holder.expression === value ? getKeyText(holder) : undefined;
    if (key === undefined || !isMemberAccess(holder)) return { node, name: "globalThis" };
    return key in globalThis ? { node: holder, name: key } : undefined;
  };

  const isGlobal = (node: ts.Identifier) =>
    !PRIMITIVE_NAMES.has(node.text) &&
    !isNamingOnly(node) &&
    node.text !== "arguments" &&
    !isOfProgram(node, checker) &&
    !isOfPackage(node, checker);

  const isReadingAlias = (value: ts.Node) => {
    const alias = value.parent;
    if (!ts.isVariableDeclaration(alias) || !isConst(alias) || !ts.isIdentifier(alias.name)) {
      return false;
    }
    const name = alias.name.text;
    return names.counts.get(name) === (names.readers.get(name) ?? 0) + 1;
  };

  const isHeld = (use: GlobalUse) => {
    const node = use.node;
    const value = getOutermostCast(node);
    if (
      (use.name === "Object" && isReadingAlias(value)) ||
      isOnlyRead(value) ||
      (ts.isIdentifier(node) && isPureObjectCall(node)) ||
      isChangingOwn(findCall(value.parent)) ||
      isConverting(value, use.name) ||
      isHandedToPackage(value, checker) ||
      (listWrittenKeys(node, checker) !== undefined && !isGivingBack(value))
    ) {
      return false;
    }
    const member =
      isMemberAccess(value.parent) && value.parent.expression === value ? value.parent : undefined;
    const found = ts.isIdentifier(node) ? getImport(node, checker) : undefined;
    if (found !== undefined && !isProcessImport(found)) {
      return !isHarmlessImport(found, member) && !isPromisified(value, checker);
    }
    const name = found === undefined ? use.name : "process";
    return member === undefined || !isHarmlessMember(member, name, checker);
  };

  let isPlain: boolean | undefined;

  const getLoaded = (node: ts.Node): ts.Node | undefined => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      return isImportingOther(node) ? node.moduleSpecifier : undefined;
    }
    return ts.isCallExpression(node) && isLoadingOther(node, checker)
      ? node.arguments[0]
      : undefined;
  };

  const listLoadedWrites = (node: ts.Node, isFollowed: boolean): Iterable<Key> => {
    const loaded = getLoaded(node);
    if (loaded === undefined) return [];
    if (!ts.isStringLiteralLike(loaded)) return [ANY_KEY];
    return isFollowed && !isNodeModule(loaded.text) ? [] : listPackageWrites(loaded);
  };

  const isMaybe = (node: ts.Node, type: ts.Type) => {
    const held = checker.getTypeAtLocation(node);
    const element = checker.getIndexTypeOfType(held, ts.IndexKind.String);
    return element === undefined
      ? checker.isTypeAssignableTo(type, held)
      : (element.flags & HELD_KINDS) !== 0;
  };

  const isTakingFrom = (node: ts.Node, type: ts.Type): boolean => {
    if (isTypeOnly(node) || isHelper(node)) return false;
    if (ts.isElementAccessExpression(node) && getKeyText(node) === undefined) {
      const isOfOwn = isLiteral(skipCasts(node.expression), checker);
      if (!isOfOwn && !isPlainKey(node, checker) && isMaybe(node.expression, type)) {
        return true;
      }
    }
    if (ts.isBindingElement(node) && node.propertyName !== undefined) {
      if (ts.isComputedPropertyName(node.propertyName) && isMaybe(node.parent, type)) return true;
    }
    if (ts.isPropertyAccessExpression(node) && LISTING_VALUES.has(node.name.text)) {
      const holder = skipCasts(node.expression);
      const call = findCall(node);
      const target = call && readCall(call)?.args.at(0);
      const isListing = ts.isIdentifier(holder) && REFLECTORS.has(holder.text);
      if (isListing && (target === undefined || isMaybe(target, type))) return true;
    }
    return ts.forEachChild(node, (inner) => isTakingFrom(inner, type)) === true;
  };

  const isProcessPlain = (node: ts.Node) => {
    isPlain ??=
      [...names.counts.keys()].every(isPlainOfProcess) &&
      !files.some((file) => isTakingFrom(file, checker.getTypeAtLocation(node)));
    return isPlain;
  };

  const addHeld = (
    node: ts.Node,
    changes: ChangedKeys,
    held: Set<string>,
    resolved: ResolvedWrites | undefined,
  ) => {
    if (isName(node) && writers.has(node.text) && isTakingWriter(node)) {
      changes.builtins.add(ANY_KEY);
    }
    if (ts.isClassLike(node) && isAboveOther(node, checker)) {
      for (const member of node.members) {
        if (isWritingThis(member)) changes.builtins.add(getFieldKey(member));
      }
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (isTypeOnly(node) || isHelper(node)) return;
    if (isName(node) && node.text === "getPrototypeOf") {
      changes.builtins.add(findPrototypeKey(node, checker));
    }
    if (findTakenKey(node, checker) !== undefined) changes.builtins.add(OWN_TAKEN_KEY);
    const isResolved = resolved?.names.has(node) === true;
    const use = ts.isIdentifier(node) && !isResolved ? findGlobal(node) : undefined;
    if (use !== undefined && isHeld(use)) {
      const found = ts.isIdentifier(use.node) ? getImport(use.node, checker) : undefined;
      const isPassive =
        found === undefined
          ? PASSIVE_NAMES.has(use.name) || (ts.isIdentifier(use.node) && isOnlyReading(use.node))
          : !isProcessImport(found);
      const isProcess = found === undefined ? use.name === "process" : isProcessImport(found);
      const isHanded = resolved?.handed.has(node) === true;
      const access = getOutermostCast(use.node).parent;
      const isOfPrototype = isMemberAccess(access) && getKeyText(access) === "prototype";
      if (!isPassive && !isHanded && !(isProcess && isProcessPlain(use.node)))
        changes.builtins.add(isReadingGlobal(use.node) ? TAKEN_KEY : ANY_KEY);
      else if (isOfPrototype) changes.builtins.add(HELD_KEY);
      else held.add(use.name);
    }
    ts.forEachChild(node, (inner) => addHeld(inner, changes, held, resolved));
  };

  const addKeys = (
    keys: readonly Key[],
    write: ResolvedWrite | undefined,
    changes: ChangedKeys,
  ) => {
    if (write?.host !== undefined) return;
    if (write?.isAdding !== true) {
      for (const key of write?.keys ?? keys) changes.builtins.add(key);
    } else if (write.keys.includes(ANY_KEY)) changes.builtins.add(ADDED_KEY);
    else addExtended(changes, ANY_KEY, write.keys);
  };

  const addWritten = (
    node: ts.Node,
    changes: ChangedKeys,
    resolved: ResolvedWrites | undefined,
  ) => {
    if (isTypeOnly(node) || isHelper(node)) return;
    if (ts.isWithStatement(node) || (isMemberAccess(node) && isWritingList(node))) {
      changes.builtins.add(ANY_KEY);
    }
    const isReflecting =
      ts.isIdentifier(node) &&
      REFLECTORS.has(node.text) &&
      !isPureObjectCall(node) &&
      resolved?.handed.has(node) !== true;
    if (isReflecting) {
      const call = node.parent.parent;
      const isOwn =
        isChangingOwn(findCall(node.parent)) ||
        isLocking(call, checker) ||
        isOnlyCompared(node) ||
        isOnlyReading(node);
      const target = ts.isCallExpression(call) ? call.arguments[0] : undefined;
      if (!isOwn) {
        const reflected = getReflectedKey(call);
        const keys =
          reflected === undefined ? target && listDefinedKeys(target, checker) : [reflected];
        addKeys(keys ?? [ANY_KEY], resolved?.writes.get(call), changes);
      }
    }
    if (isMemberAccess(node) && !isLiteral(skipCasts(node.expression), checker)) {
      const value = getOutermostCast(node);
      if (isInTarget(value) || ts.isDeleteExpression(value.parent)) {
        const key = getWrittenKey(node, checker);
        const isRelinkingOwn = key === "__proto__" && isFromCaller(skipCasts(node.expression));
        if (key === "__proto__" && !isRelinkingOwn) changes.builtins.add(ANY_KEY);
        if (key !== "__proto__" && findMaker(node.expression) === undefined) {
          addKeys([key], resolved?.writes.get(node), changes);
        }
        addFunctionWrite({ holder: node.expression, keys: [key] }, changes);
      }
    }
    ts.forEachChild(node, (inner) => addWritten(inner, changes, resolved));
  };

  const listNameChanges = (
    node: ts.Node & { text: string },
    changes: ChangedKeys,
  ): readonly Key[] => {
    if (ts.isIdentifier(node) && isHandedToPackage(node, checker)) return [];
    if (ts.isIdentifier(node) && isWholeGlobal(node)) {
      const written = listWrittenKeys(node, checker) ?? [];
      return written.includes(ANY_KEY) && isOfOwnGlobal(node)
        ? [TAKEN_KEY]
        : addNamed(written, changes);
    }
    if (FINDING_NAMES.has(node.text)) {
      const written = ts.isIdentifier(node) ? listWrittenKeys(node, checker) : undefined;
      if (written === undefined) {
        if (isOnlyCompared(node)) return [];
        const found = findFoundKey(node, checker);
        return found === undefined ? [] : [found];
      }
      return addNamed(written, changes);
    }
    if (LINK_NAMES.has(node.text)) return listLinkChanges(node);
    if (!ts.isIdentifier(node) || !isGlobal(node)) return [];
    const changed = listWrittenKeys(node, checker);
    if (changed !== undefined) return addNamed(changed, changes);
    const isKnown =
      !REFLECTORS.has(node.text) ||
      isKnownObjectCall(node) ||
      getReflectedKey(node.parent.parent) !== undefined ||
      isRelinking(node.parent.parent) ||
      isChangingOwn(findCall(node.parent)) ||
      isOnlyCompared(node) ||
      isOnlyReading(node);
    return isKnown ? [] : [ANY_KEY];
  };

  const addChanges = (
    node: ts.Node,
    changes: ChangedKeys,
    resolved: ResolvedWrites | undefined,
  ) => {
    if (isTypeOnly(node) || isHelper(node)) return;
    const taken = findTakenKey(node, checker);
    if (taken !== undefined) changes.builtins.add(taken);
    const settled = resolved?.writes.get(node);
    const write = findFunctionWrite(node, checker);
    if (settled?.host !== undefined) addHostWrite(settled.host, settled, changes);
    else if (write !== undefined) addFunctionWrite(write, changes);
    if (isMemberAccess(node) && isThisField(node) && isInUnnamed(node)) {
      for (const key of listWrittenKeys(node, checker) ?? []) changes.builtins.add(key);
    }
    const isResolved = resolved?.names.has(node) === true || resolved?.handed.has(node) === true;
    if (isName(node) && !isResolved) {
      for (const key of listNameChanges(node, changes)) changes.builtins.add(key);
    }
    ts.forEachChild(node, (inner) => addChanges(inner, changes, resolved));
  };

  return { listLoadedWrites, addHeld, addWritten, addChanges, isChangingOwn, isFromCaller };
};
