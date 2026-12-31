import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { getOutermostCast } from "./read-state";
import {
  BUILTIN_METHODS,
  getKey,
  getTakenName,
  isCalled,
  isMemberAccess,
  isTakenField,
} from "./skipped-writes";

/** What JavaScript itself may write where code names one of its functions. */
export type Effect = "none" | "making" | "unknown";

const createNames = (text: string): ReadonlySet<string> => new Set(text.split(" "));

const HARMLESS_METHODS = createNames(
  "constructor apply bind call at every find findIndex findLast findLastIndex forEach includes " +
    "indexOf join lastIndexOf reduce reduceRight some toReversed toSorted toSpliced with " +
    "entries get has keys values add clear copyWithin delete fill getOrInsert " +
    "getOrInsertComputed pop push reverse set shift sort unshift compile " +
    "difference intersection isDisjointFrom isSubsetOf isSupersetOf symmetricDifference union " +
    "hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString toString valueOf " +
    "exec test toJSON toExponential toFixed toPrecision " +
    "charAt charCodeAt codePointAt endsWith isWellFormed localeCompare normalize padEnd padStart " +
    "repeat startsWith substr substring toLocaleLowerCase toLocaleUpperCase toLowerCase " +
    "toUpperCase toWellFormed trim trimEnd trimLeft trimRight trimStart " +
    "anchor big blink bold fixed fontcolor fontsize italics link small strike sub sup",
);

const DATE_METHOD =
  /^([gs]et(UTC)?(Date|Day|FullYear|Hours|Milliseconds|Minutes|Month|Seconds|Time|Year)|getTimezoneOffset|to(Locale|ISO|UTC|GMT)?(Date|Time)?String)$/;

const MAKING_METHODS = createNames(
  "concat filter flat flatMap map slice splice match matchAll replace replaceAll search split",
);

const MAKERS = createNames("from fromAsync of");

const KNOWN_FUNCTIONS = createNames(
  "Array BigInt Boolean Date Error Map Number Object RangeError RegExp Set String Symbol " +
    "SyntaxError TypeError WeakMap WeakSet isFinite isNaN parseFloat parseInt structuredClone",
);

const HARMLESS_VALUES = createNames(
  "BigInt Boolean Infinity NaN Number String isFinite isNaN parseFloat parseInt undefined",
);

const KNOWN_STATICS = new Map([
  ["Array", createNames("from isArray of")],
  ["BigInt", createNames("asIntN asUintN")],
  ["Date", createNames("UTC now parse")],
  ["Error", createNames("isError")],
  ["JSON", createNames("isRawJSON parse rawJSON stringify")],
  ["Map", createNames("groupBy")],
  ["Math", new Set(Object.getOwnPropertyNames(Math))],
  [
    "Number",
    createNames(
      "EPSILON MAX_SAFE_INTEGER MAX_VALUE MIN_SAFE_INTEGER MIN_VALUE NEGATIVE_INFINITY NaN " +
        "POSITIVE_INFINITY isFinite isInteger isNaN isSafeInteger parseFloat parseInt",
    ),
  ],
  [
    "Object",
    createNames(
      "assign create defineProperties defineProperty entries freeze fromEntries " +
        "getOwnPropertyDescriptor getOwnPropertyDescriptors getOwnPropertyNames " +
        "getOwnPropertySymbols getPrototypeOf groupBy hasOwn is isExtensible isFrozen isSealed " +
        "keys preventExtensions seal values",
    ),
  ],
  ["RegExp", createNames("escape")],
  ["String", createNames("fromCharCode fromCodePoint raw")],
  [
    "Symbol",
    createNames(
      "asyncDispose asyncIterator dispose for hasInstance isConcatSpreadable iterator keyFor " +
        "match matchAll replace search split toPrimitive toStringTag unscopables",
    ),
  ],
]);

const isRebound = (node: ts.Node) => {
  const member = getOutermostCast(node).parent;
  return (
    ts.isPropertyAccessExpression(member) && ["apply", "bind", "call"].includes(member.name.text)
  );
};

const countArguments = (node: ts.Node) =>
  ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)
    ? (node.parent.arguments?.length ?? 0)
    : 0;

const isHeritage = (node: ts.Node) =>
  ts.isExpressionWithTypeArguments(node.parent) && ts.isHeritageClause(node.parent.parent);

/** Gets the effect of a member that code names, without the effects of the code that it runs. */
export const getMemberEffect = (node: ts.Node): Effect => {
  const name = isTakenField(node)
    ? getTakenName(node)
    : isMemberAccess(node)
      ? getKey(node)
      : undefined;
  if (name === undefined) return "none";
  if (MAKERS.has(name)) return isRebound(node) ? "unknown" : "making";
  if (MAKING_METHODS.has(name)) return "making";
  return !BUILTIN_METHODS.has(name) || HARMLESS_METHODS.has(name) || DATE_METHOD.test(name)
    ? "none"
    : "unknown";
};

/** Gets the effect of code that names a global. */
export const getGlobalEffect = (node: ts.Identifier): Effect => {
  const parent = node.parent;
  const name = node.text;
  if (name === "Intl" || HARMLESS_VALUES.has(name)) return "none";
  if (isMemberAccess(parent) && parent.expression === node) {
    const key = getKey(parent) ?? "";
    if (KNOWN_STATICS.get(name)?.has(key) !== true) return "unknown";
    const isSafe =
      name === "Array" || name === "Object"
        ? isCalled(parent)
        : key !== "parse" || name !== "JSON" || (isCalled(parent) && countArguments(parent) < 2);
    return isSafe ? "none" : "unknown";
  }
  const isUsed =
    (isCalled(node) && (name !== "structuredClone" || countArguments(node) < 2)) ||
    isHeritage(node) ||
    ts.isTypeOfExpression(parent) ||
    (ts.isBinaryExpression(parent) &&
      parent.right === node &&
      parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword);
  return isUsed && KNOWN_FUNCTIONS.has(name) ? "none" : "unknown";
};

const isReturningValue = (node: ts.SignatureDeclaration) => {
  const visit = (inner: ts.Node): boolean =>
    ts.isReturnStatement(inner)
      ? inner.expression !== undefined
      : !ts.isFunctionLike(inner) &&
        !ts.isClassLike(inner) &&
        ts.forEachChild(inner, (child) => visit(child) || undefined) === true;
  return "body" in node && node.body !== undefined && visit(node.body);
};

/** Whether a function or a class may give something else than a new object where code makes an instance. */
export const isReturningOther = (node: ts.Node) =>
  ts.isClassLike(node)
    ? node.members.some((member) => ts.isConstructorDeclaration(member) && isReturningValue(member))
    : !ts.isFunctionLike(node) || ts.isArrowFunction(node) || isReturningValue(node);

/** Whether a class sets fields on each instance, which may be an object that its base returns. */
export const isAddingFields = (node: ts.ClassLikeDeclaration) =>
  node.members.some(
    (member) =>
      (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static) === 0 &&
      (ts.isPropertyDeclaration(member) ||
        (member.name !== undefined && ts.isPrivateIdentifier(member.name))),
  );

/** Gets what a class extends. */
export const getBase = (node: ts.ClassLikeDeclaration) => {
  const clause = node.heritageClauses?.find((part) => part.token === ts.SyntaxKind.ExtendsKeyword);
  return clause && skipCasts(clause.types[0].expression);
};
