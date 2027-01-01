import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { KEYWORDS } from "../../lexer";
import { parseModule } from "../../parser";
import type { Definition, Expression } from "../../ast";
import { compareNames } from "../../obligations/module";
import { getSetBound } from "../../values";
import { formatString } from "../../printer";
import {
  type FunctionNode,
  getCommonJsExports,
  type CommonJsFunction,
  getAnyFunction,
  getBaseName,
  getBoundNames,
  getClassMembers,
  getExportedClasses,
  getPassedParameters,
  getThisParameter,
  type ClassMember,
  hasExports,
  hasModifier,
  isGlobalType,
  isCast,
  isObjectType,
  isPlain,
  isScript,
  isTypeReference,
  skipCasts,
} from "../context";
import { isProcessDeclared, isProcessExit } from "../common-js";
import { getPathRoot, pathToFileURL } from "../../paths";
import { createNames, getFreshName } from "../names";
import { getMayReadArguments } from "./eval-code";
import { hasIdentifier, type Lookup, readStepGuards, type StepGuard } from "./guards";
import { findHandedObject, findReturnedReference } from "./handed-objects";
import { getOuterParts } from "./locals";
import { createParameterLookups } from "./parameter-lookups";
import { createPassedLookups, getMissedNote } from "./passed-values";
import { createStateWrites } from "./state-writes";
import {
  getTags,
  INVARIANT_TAGS,
  PREDICATE_TAGS,
  PREVIOUS_STATE_TAGS,
  TEMPORAL_TAGS,
  VALUE_TAGS,
} from "./tags";
import { getUnitsOf } from "./units";
import { CONSTRUCTED, createListedValues, type ListedValues } from "./listed-values";
import { type CallSite, findCallSites } from "./call-sites";
import { isPrimitiveType } from "../proof-domains";
import { CALL_NAME, listMet, MONITOR_NAME, NOTE_NAME } from "../../contracts/lowered-tags";
import { createProgram, getCompiledText, type Library, parseFile } from "../program";
import { getHostSystem, type ProgramSystem } from "../system";
import { createModuleExports, type ExportBinding } from "./module-exports";
import { getFocusUse } from "./dom-focus";
import { findMemberNames, isOwnFile } from "./dom-names";
import { COORDINATES, createComponentReader, NUMBERS, type ReactProject, TEXTS } from "./react";
import { returnsStatefulFunction } from "./returned-function";
import { getReturnedMethods } from "./returned-methods";
import {
  findAppliedFunction,
  findSharedArguments,
  findUnsharedValues,
  type SharedArgument,
} from "./shared-arguments";
import { EITHER_FORMAT, getSkippedMemberNotes, nameSome } from "./skipped-members";
import { getUnfiredEvents } from "./unfired-handlers";
import {
  type CalledMember,
  type ClassInstance,
  type InstanceParameter,
  type LimitedInstance,
  getEndlessGrowth,
  isReadOnly,
  TOTAL_OPERATORS,
} from "./instances";

const {
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrayTypeNode,
  isArrowFunction,
  isBigIntLiteral,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isClassLike,
  isComputedPropertyName,
  isElementAccessExpression,
  isEnumMember,
  isExportAssignment,
  isExportDeclaration,
  isExpression,
  isExpressionStatement,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isFunctionTypeNode,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isLiteralExpression,
  isLiteralTypeNode,
  isMappedTypeNode,
  isMethodDeclaration,
  isNamedExports,
  isNamedImports,
  isNamedTupleMember,
  isNamespaceImport,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameter,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isPropertySignature,
  isReturnStatement,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isStringLiteralLike,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isThrowStatement,
  isTupleTypeNode,
  isTypeAliasDeclaration,
  isTypeNode,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  isVariableStatement,
  isYieldExpression,
} = ts;

import { collectTypeChecks } from "./type-checks";
import { getExportLines, SKIPPED_EXPORT, type ExportCounts } from "./export-lines";
export { getExportLines, SKIPPED_EXPORT, type ExportCounts };

export interface StateVariable {
  name: string;
}

export interface JsTlaScript {
  isScript: true;
  notes: string[];
  exportCounts: ExportCounts | undefined;
  assuming: readonly string[];
}

export const getScriptEntry = (sourceFile: ts.SourceFile): JsTlaScript | undefined => {
  const commonJs = getCommonJsExports(sourceFile);
  if (!isScript(sourceFile, commonJs)) return undefined;
  return {
    isScript: true,
    notes: [],
    assuming: [],
    exportCounts: hasExports(sourceFile, commonJs)
      ? { called: 0, functions: 0, partlyCalled: 0, calledOnLiterals: 0, partlyChecked: 0 }
      : undefined,
  };
};

type BindingNode =
  | ts.PropertyName
  | FunctionNode
  | ts.MethodDeclaration
  | ts.GetAccessorDeclaration
  | ts.ExportAssignment;

interface MappedType extends ts.ObjectType {
  constraintType?: ts.Type;
  modifiersType: ts.Type;
}

interface MappedParameter {
  parameter: ts.Type;
  isWhole: boolean;
  isStripped: boolean;
}

interface TypePair {
  value: ts.Type;
  type: ts.Type;
}

interface TypeTermRules {
  known: Map<ts.Type, TypeTerm[]>;
  getChosen: (parameter: ts.Type) => ts.Type | undefined;
}

type TypeOrigin = ts.TypeNode | ts.Symbol;

interface TypeWalk {
  rules: TypeTermRules;
  mostLevels: number;
  growingTypes: number;
  builtTypes: ts.Type[];
  cutTypes: Set<string>;
  brands: Set<string>;
}

interface TypeTerm {
  text: string;
  types: readonly ts.Type[];
  isOuterType: readonly boolean[];
  origins: readonly TypeOrigin[];
  originLevels: readonly number[];
}

const getTypeOrigin = (type: ts.Type) =>
  (isTypeReference(type) ? type.node : undefined) ??
  (isObjectType(type) ? type.getSymbol() : undefined);

// HACK: TypeScript doesn't declare the id. It rises where a type grows and falls inside a type written out.
const getTypeId = (type: ts.Type) => ("id" in type && typeof type.id === "number" ? type.id : 0);

const hasNoTypeArguments = (type: ts.Type) =>
  type.aliasSymbol === undefined
    ? type.isClassOrInterface()
    : type.aliasTypeArguments === undefined;

const countLevels = (outer: readonly ts.Type[], origin: TypeOrigin) => {
  const first = outer.findIndex((innerType) => getTypeOrigin(innerType) === origin);
  if (first === -1) return 0;
  let levels = 0;
  let oldestId = Infinity;
  for (const type of outer.slice(first)) {
    if (hasNoTypeArguments(type)) {
      levels = 0;
      oldestId = Infinity;
    }
    if (getTypeOrigin(type) === undefined) continue;
    const id = getTypeId(type);
    levels = id < oldestId ? 1 : levels + 1;
    oldestId = Math.min(oldestId, id);
  }
  return levels;
};

const hasPair = (pairs: readonly TypePair[], pair: TypePair) =>
  pairs.some((other) => other.value === pair.value && other.type === pair.type);

const isSameOuter = (typeTerm: TypeTerm, outer: readonly ts.Type[]) =>
  typeTerm.types.every((query, index) => outer.includes(query) === typeTerm.isOuterType[index]) &&
  typeTerm.origins.every(
    (query, index) => countLevels(outer, query) === typeTerm.originLevels[index],
  );

interface Declared {
  name: string;
  declaration: ts.FunctionDeclaration | ts.VariableDeclaration | ts.ExportAssignment;
  identifier: BindingNode;
}

interface Exported {
  name: string;
  declaration: ts.Node;
  identifier: BindingNode;
  node: FunctionNode | ts.SignatureDeclaration;
  body: ts.ConciseBody;
  tags: Map<string, string>;
  signature?: { value: ts.Signature; note: string; isArityDispatched: boolean };
  label?: string;
  imported?: { file: ts.SourceFile; name: string; path: string };
  method?: CalledMember;
}

export interface ModelRefinement {
  readonly name: string;
  readonly target: string;
  readonly spec: string | undefined;
}

interface SymmetricType {
  name: string;
  values: string[];
  explicit?: boolean;
  named?: { value: string; at: string };
}

interface Parameter {
  node: ts.ParameterDeclaration;
  name: string;
  symbol: ts.Symbol | undefined;
  type: ts.Type;
  props: ReadonlySet<string> | undefined;
}

interface ListedProps {
  kind: "listed";
}

interface StoppedProps {
  kind: "stopped";
  reason: string;
}

interface NarrowedProps {
  kind: "narrowed";
  sampled: ts.Symbol[];
  leftOut: ts.Symbol[];
  unread: number;
}

type PropsPlan = ListedProps | StoppedProps | NarrowedProps;

interface Domain {
  text: string;
  size: number;
  values: ListedValues;
  isTagged?: boolean;
}

interface Guard {
  isDependent: boolean;
  sets: ts.Expression[];
}

interface ListedCollection {
  expression: ts.Expression;
  index: number;
  helper: string | undefined;
  kind: "array" | "map" | "object" | "set";
}

interface HeldCollection {
  type: ts.Type;
  handed: ReturnType<typeof findHandedObject>;
  kind: TestedCollection["kind"];
}

interface WeakCollection {
  expression: ts.Expression;
  index: number;
  helper: string | undefined;
  kind: "weak";
  keys: readonly string[];
}

export type TestedCollection = ListedCollection | WeakCollection;

export interface TestedStep {
  action: string;
  collections: ReadonlyMap<string, TestedCollection[]>;
}

export interface SharedCall extends SharedArgument {
  action: string;
  node: ts.SignatureDeclaration;
  called: string;
}

interface ExportFacts {
  rung: Rung;
  parameters: Parameter[];
  domains: (Domain | Infinite)[];
  nameStarts: readonly number[];
  assumed: string[];
  hasMixed: boolean;
  isMixed: boolean;
  isPartial: boolean;
  guarded: ReadonlyMap<Parameter, Guard>;
}

interface RungWalk {
  getFacts: (index: number) => ExportFacts;
  unsure: number;
  isMixable: boolean;
  fields: readonly (readonly DeferredField[])[];
}

interface SampledFacts {
  facts: ExportFacts;
  isFitting: boolean;
}

interface ChosenValues {
  plan: PropsPlan;
  facts: ExportFacts;
  isFitting: boolean;
  omissions: readonly string[];
}

interface ReachedModule {
  binding: string;
  specifier: string;
}

const getBindingName = (node: BindingNode) => (isIdentifier(node) ? node.text : "*default*");

export interface CalledFunction {
  path: readonly string[];
  module?: ReachedModule;
}

interface CalledPath extends CalledFunction {
  isNew: boolean;
  runner: CalledFunction | undefined;
}

const getFunctionText = (called: CalledFunction) =>
  `${called.module === undefined ? "" : `import(${JSON.stringify(called.module.specifier)}).`}${called.path.join(".")}`;

export const getCallText = (called: CalledPath, args: string) => {
  const call = `${called.isNew ? "new " : ""}${getFunctionText(called)}${args}`;
  return called.runner === undefined ? call : `${getFunctionText(called.runner)}(${call})`;
};

interface ConstructorParameter {
  name: string;
  type: ts.Type;
  node: ts.TypeNode | undefined;
  isOptional: boolean;
}

interface DeclaredParameter extends ConstructorParameter {
  isRest: boolean;
}

interface Constructor extends CalledPath {
  parameters: ConstructorParameter[];
  returned: ts.Type;
  typeParameters: readonly ts.Type[];
}

interface Factory extends Constructor {
  symbol: ts.Symbol | undefined;
}

interface ConstructedPart {
  symbol: ts.Symbol | undefined;
  constructor: Constructor;
  domains: Domain[];
}

interface IncomparableConstructor {
  constructor: Constructor;
  mask: number;
}

interface Construction {
  domains: readonly (Domain | undefined)[];
  partialMask: number;
}

interface DeferredField {
  token: string;
  constructor: Constructor;
  domains: readonly Domain[];
}

interface ConstructedParameter {
  binding: string;
  parameter: InstanceParameter;
  domain: string | Infinite;
  taken: string[];
  unchosen: string | undefined;
  size: number;
}

interface ConstructedLists {
  parameters: ConstructedParameter[];
  taken: string[];
  count: number;
  most: number;
}

interface UntypedCall {
  node: ts.Node;
  names: ReadonlySet<string>;
  noteIndex: number;
  note: string;
}

interface Substitution {
  type: ts.Type;
  level: number;
}

type ExpansionKey = ts.Type | ts.Symbol | undefined;

interface Expansion {
  type: ts.Type;
  id: number;
}

type DomainEffect =
  | { kind: "note"; group: number; note: string }
  | { kind: "unsure" | "mixed"; group: number }
  | { kind: "field"; index: number; deferred: DeferredField };

interface DomainFrame {
  mostExpanding: number;
  leastExpandingCut: number;
  mostConstructing: number;
  leastConstructingCut: number;
  constructingDepth: number;
  effectStart: number;
  reads: Map<ts.Type, Substitution | undefined>;
  asked: Set<number>;
  isOuter: boolean;
}

interface DomainSearch {
  node?: ts.TypeNode;
  isHeldOptional?: boolean;
  isMethod?: boolean;
  props?: ReadonlySet<string>;
}

interface FieldSearch {
  isHeldOptional?: (position: number) => boolean;
  isMethod?: boolean;
}

interface StoredDepths {
  mostExpanding: number | undefined;
  leastExpandingCut: number | undefined;
  mostConstructing: number | undefined;
  leastConstructingCut: number | undefined;
}

interface DomainRow extends StoredDepths {
  order: number;
  found: (Domain | Infinite)[];
  effects: readonly DomainEffect[];
  firstName: number;
  endName: number;
  readsStart: number;
  readsEnd: number;
  askedStart: number;
  openStart: number;
  openEnd: number;
}

const hasId = (ids: Int32Array, start: number, end: number, id: number) => {
  let low = start;
  let high = end - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const found = ids[middle];
    if (found === id) return true;
    if (found < id) low = middle + 1;
    else high = middle - 1;
  }
  return false;
};

interface DomainRowNode {
  rows: readonly DomainRow[];
  next: Map<ts.Type, Map<ts.Type, DomainRowNode>> | undefined;
}

interface DomainRowTree extends DomainRowNode {
  mask: number;
  node: ts.TypeNode | undefined;
  isHeldOptional: boolean;
  isMethod: boolean;
  props: ReadonlySet<string> | undefined;
  isSampling: boolean;
  isMixing: boolean;
  eagerRung: number;
  numberRung: number;
  isRunAllowed: boolean;
}

interface WrittenMember {
  type: ts.Type;
  node?: ts.TypeNode;
}

interface WrittenPlace {
  place: number;
  node: ts.TypeNode | undefined;
}

interface Infinite {
  type: ts.Type | undefined;
  reason: string;
  // Whether TLC can't compare the values, which tla-ts could list.
  isIncomparable?: boolean;
}

type ShapeKind = "model" | "boolean" | "number" | "bigint" | "string" | "set" | "function";

type ShapePart = ts.Type | ShapeKind;

interface Shape {
  kind: ShapeKind;
  keys?: ShapePart;
  values?: ReadonlyMap<string, ShapePart>;
  rest?: ShapePart;
}

const MUTATING_METHODS = new Set([
  "push",
  "unshift",
  "pop",
  "shift",
  "add",
  "delete",
  "clear",
  "set",
  "getOrInsert",
  "getOrInsertComputed",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
  "splice",
]);

const MAX_ARRAY_LENGTH = 3;

const MOST_CONSTRUCTED_DEPTH = 2;

const MOST_PATH_LENGTH = 3;

const MOST_NESTED_TYPES = 24;
const MOST_NESTED_LEVELS = 8;
const FEWEST_NESTED_LEVELS = 2;
const MOST_GROWING_TYPES = 4096;

export const UNKNOWN_VALUES = [
  { label: "undefined", value: "[s |-> s, v |-> Undefined]", lowered: "Undefined" },
  { label: "null", value: "[s |-> s, v |-> Null]", lowered: "Null" },
  { label: "0", value: "[s |-> s, v |-> IntV(0)]", lowered: "IntV(0)" },
  { label: '""', value: "[s |-> s, v |-> Str(<<>>)]", lowered: "Str(<<>>)" },
  { label: "true", value: "[s |-> s, v |-> Bool(TRUE)]", lowered: "Bool(TRUE)" },
  {
    label: "{}",
    value: "NewRecord(s, <<>>)",
    lowered: '[type |-> "lobject", keys |-> <<>>, vals |-> <<>>]',
  },
  { label: "[]", value: "NewArray(s, <<>>)", lowered: '[type |-> "larray", elems |-> <<>>]' },
];

export const STRING_VALUES = ["", "a", "b"];

export const DATE_VALUES = [
  "Invalid Date",
  "-271821-04-20T00:00:00.000Z",
  "1969-12-31T23:59:59.999Z",
  "1970-01-01T00:00:00.000Z",
  "2024-02-29T12:30:45.678Z",
  "+275760-09-13T00:00:00.000Z",
];

const TAGGED_KINDS = new Set(["number", "string", "bigint"]);

const MODEL_LITERALS = new Set(["Null", "Undefined"]);
const TAGGED_SHAPE: Shape = { kind: "function", keys: "string", values: new Map() };

const MOST_TYPE_CHARACTERS = 320;

const INTRINSICS = [
  { keyword: ts.SyntaxKind.AnyKeyword, flag: ts.TypeFlags.Any },
  { keyword: ts.SyntaxKind.UnknownKeyword, flag: ts.TypeFlags.Unknown },
  { keyword: ts.SyntaxKind.StringKeyword, flag: ts.TypeFlags.String },
  { keyword: ts.SyntaxKind.NumberKeyword, flag: ts.TypeFlags.Number },
  { keyword: ts.SyntaxKind.BigIntKeyword, flag: ts.TypeFlags.BigInt },
  { keyword: ts.SyntaxKind.BooleanKeyword, flag: ts.TypeFlags.Boolean },
  { keyword: ts.SyntaxKind.SymbolKeyword, flag: ts.TypeFlags.ESSymbol },
  { keyword: ts.SyntaxKind.VoidKeyword, flag: ts.TypeFlags.Void },
  { keyword: ts.SyntaxKind.NeverKeyword, flag: ts.TypeFlags.Never },
  { keyword: ts.SyntaxKind.ObjectKeyword, flag: ts.TypeFlags.NonPrimitive },
];

const FIRST_LITERALS = ["Undefined", "Null", "FALSE", "TRUE"];

const UNTYPED_KIND = "any, as an untyped parameter is";

const ANY_KIND = "any";

const UNLISTED_KINDS = [
  UNTYPED_KIND,
  ANY_KIND,
  "unknown",
  "a function",
  "an instance of a class",
  "an object with methods",
];

export const VALUE_KINDS = [
  "string",
  "number",
  "bigint",
  "boolean",
  "array",
  "Set",
  "Map",
  "object",
];

interface Rung {
  values: readonly number[];
  length: number;
  numbers: NumberRange;
}

interface NumberRange {
  text: string;
  least: number;
  size: number;
}

const getNumberRange = (least: number, most: number): NumberRange => ({
  text: `${least}..${most}`,
  least,
  size: most - least + 1,
});

const RUNGS: readonly Rung[] = [
  { values: [0, 1, 2], length: MAX_ARRAY_LENGTH, numbers: getNumberRange(-3, 3) },
  { values: [0, 1], length: 2, numbers: getNumberRange(-1, 1) },
  { values: [0], length: 1, numbers: getNumberRange(0, 1) },
];

const ALL_RUNGS = (1 << RUNGS.length) - 1;

const NO_DOMAINS: Domain[] = [];

const NOT_LISTED: (Domain | Infinite)[] = [];

const NOT_CONSTRUCTED: Construction = {
  domains: RUNGS.map(() => undefined),
  partialMask: 0,
};

const NO_PARTS: ConstructedPart[] = [];

const PARTIAL_NOTE = "only";

const LISTED_PROPS: ListedProps = { kind: "listed" };

const NO_ROWS: readonly DomainRow[] = [];

const NO_EFFECTS: readonly DomainEffect[] = [];

const getStoredDepth = (depth: number, base: number) =>
  Number.isFinite(depth) ? depth - base : undefined;

const getUniform = (found: Domain | Infinite) => RUNGS.map(() => found);

const getRungMask = (mask: number, isIncluded: (index: number) => boolean) => {
  let included = 0;
  for (let index = 0; index < RUNGS.length; index++) {
    if (mask & (1 << index) && isIncluded(index)) included |= 1 << index;
  }
  return included;
};

const getLowestRung = (mask: number) => 31 - Math.clz32(mask & -mask);

const mapRungs = <Result>(
  mask: number,
  inputs: readonly (readonly unknown[] | undefined)[],
  get: (index: number, group: number) => Result,
) => {
  const results: Result[] = [];
  let assigned = 0;
  for (let index = 0; index < RUNGS.length; index++) {
    if ((mask & (1 << index)) === 0 || assigned & (1 << index)) continue;
    const group = getRungMask(mask & ~assigned, (other) =>
      inputs.every((input) => input === undefined || input[other] === input[index]),
    );
    assigned |= group;
    const result = get(index, group);
    for (let other = index; other < RUNGS.length; other++) {
      if (group & (1 << other)) results[other] = result;
    }
  }
  return results;
};

const FIELD_MARK = "\u0001";

const NAME_MARK = "\u0002";

const BOUND_PREFIXES = [
  "argument",
  "element",
  "field",
  "index",
  "inner",
  "integer",
  "keys",
  "length",
  "reason",
  "record",
  "signals",
  "table",
  "value",
  "marked_value",
] as const;

type BoundPrefix = (typeof BOUND_PREFIXES)[number];

const QUOTED = String.raw`"[^"\\]*(?:\\.[^"\\]*)*"?`;

const QUOTED_OR_NAME = new RegExp(String.raw`${QUOTED}|\b[A-Za-z_]\w*`, "g");

const QUOTED_OR_BOUND = new RegExp(String.raw`${QUOTED}|${NAME_MARK}\d+${NAME_MARK}`, "g");

const NUMBERED_BOUND_NAME = new RegExp(String.raw`\b(?:${BOUND_PREFIXES.join("|")})_\d`);

const MOST_FIELD_SUFFIX = `_${Number.MAX_SAFE_INTEGER}`.length;

const replaceTokens = (text: string, mark: string, replace: (token: string) => string) => {
  if (!text.includes(mark)) return text;
  let replaced = "";
  let start = 0;
  let isQuoted = false;
  for (let position = 0; position < text.length; position++) {
    const character = text[position];
    if (isQuoted) {
      if (character === "\\") position++;
      else if (character === '"') isQuoted = false;
    } else if (character === '"') {
      isQuoted = true;
    } else if (character === mark) {
      const end = text.indexOf(mark, position + 1) + 1;
      replaced += text.slice(start, position) + replace(text.slice(position, end));
      start = end;
      position = end - 1;
    }
  }
  return replaced + text.slice(start);
};

const INSTANTIATED_LISTS = 10_000;

const MOST_DOMAIN_CHARACTERS = 1_000_000;

const GUARDED = "GuardedSet";
const MODEL_NAMES = new Set(["heap", "model", GUARDED]);

const getRoot = (node: ts.Expression): ts.Expression =>
  isPropertyAccessExpression(node) ||
  isElementAccessExpression(node) ||
  isParenthesizedExpression(node) ||
  isNonNullExpression(node)
    ? getRoot(node.expression)
    : node;

export const getWritten = (node: ts.Node) => {
  if (
    isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) {
    return node.left;
  }
  if (
    (isPostfixUnaryExpression(node) || isPrefixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken)
  ) {
    return node.operand;
  }
  return isCallExpression(node) &&
    isPropertyAccessExpression(node.expression) &&
    MUTATING_METHODS.has(node.expression.name.text) &&
    !isArrayLiteralExpression(skipCasts(node.expression.expression))
    ? node.expression.expression
    : undefined;
};

export const getWrittenRoots = (target: ts.Expression): ts.Expression[] => {
  if (isArrayLiteralExpression(target)) return target.elements.flatMap(getWrittenRoots);
  if (isObjectLiteralExpression(target)) {
    return target.properties.flatMap((property) =>
      isPropertyAssignment(property)
        ? getWrittenRoots(property.initializer)
        : isShorthandPropertyAssignment(property)
          ? [property.name]
          : isSpreadAssignment(property)
            ? getWrittenRoots(property.expression)
            : [],
    );
  }
  if (isSpreadElement(target)) return getWrittenRoots(target.expression);
  return [getRoot(target)];
};

const createSymbolReader = (checker: ts.TypeChecker) => (node: ts.Node) =>
  isShorthandPropertyAssignment(node.parent) && node.parent.name === node
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);

export const hasWriterOfModuleVariable = (file: ts.SourceFile, checker: ts.TypeChecker) => {
  const first = file.statements[0];
  const wrapper =
    first !== undefined &&
    isExpressionStatement(first) &&
    isParenthesizedExpression(first.expression) &&
    isFunctionExpression(first.expression.expression)
      ? first.expression.expression
      : undefined;
  const moduleBody = wrapper?.body ?? file;
  const held = new Set<ts.Node>([
    ...(wrapper === undefined
      ? []
      : wrapper.parameters.filter(
          (parameter) =>
            isIdentifier(parameter.name) && ["exports", "module"].includes(parameter.name.text),
        )),
    ...moduleBody.statements.flatMap((statement) =>
      isVariableStatement(statement) ? statement.declarationList.declarations : [],
    ),
  ]);
  const getSymbol = createSymbolReader(checker);
  const findWrites = createStateWrites(getSymbol, getWritten, (node) => node === moduleBody);
  const isHeld = (root: ts.Expression) => {
    const declaration = isIdentifier(root) ? getSymbol(root)?.valueDeclaration : undefined;
    return (
      declaration !== undefined &&
      held.has(
        isBindingElement(declaration)
          ? ts.walkUpBindingElementsAndPatterns(declaration)
          : declaration,
      )
    );
  };
  const isWriting = (node: ts.Node, isCalled: boolean): boolean => {
    const written = isCalled ? getWritten(node) : undefined;
    return (
      (written !== undefined && getWrittenRoots(written).some(isHeld)) ||
      (isCalled && findWrites(node).some((owner) => held.has(owner))) ||
      (ts.forEachChild(node, (child) => isWriting(child, isCalled || isFunctionLike(node))) ??
        false)
    );
  };
  return moduleBody.statements.some((statement) => isWriting(statement, false));
};

const isAlwaysThrowing = (node: FunctionNode) => {
  const body = node.body;
  const isReturning = (inner: ts.Node): boolean =>
    isReturnStatement(inner) ||
    (!isFunctionLike(inner) && (ts.forEachChild(inner, isReturning) ?? false));
  return (
    body !== undefined &&
    isBlock(body) &&
    isPlain(node) &&
    body.statements.length > 0 &&
    isThrowStatement(body.statements[body.statements.length - 1]) &&
    !isReturning(body)
  );
};

const isInertValue = (argument: ts.Expression): boolean =>
  isLiteralExpression(argument) ||
  isIdentifier(argument) ||
  isFunctionExpression(argument) ||
  isArrowFunction(argument) ||
  [ts.SyntaxKind.NullKeyword, ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(
    argument.kind,
  ) ||
  (isPrefixUnaryExpression(argument) &&
    argument.operator === ts.SyntaxKind.MinusToken &&
    (isNumericLiteral(argument.operand) || isBigIntLiteral(argument.operand))) ||
  (isArrayLiteralExpression(argument) && argument.elements.every(isInertValue)) ||
  (isObjectLiteralExpression(argument) &&
    argument.properties.every(
      (property) =>
        isPropertyAssignment(property) &&
        !isComputedPropertyName(property.name) &&
        isInertValue(property.initializer),
    ));

const junction = (bullet: string, items: readonly string[]) =>
  items.length === 1 ? items[0] : items.map((item) => `\n  ${bullet} ${item}`).join("");

const isTlcInteger = (value: number) => Number.isInteger(value) && Math.abs(value) < 2 ** 31;

const isNumericKey = (key: string) => /^(?:0|-?[1-9]\d*)$/.test(key) && isTlcInteger(Number(key));

const isFieldName = (key: string) => /^\w*[A-Za-z]\w*$/.test(key) && !KEYWORDS.has(key);

// HACK: TypeScript gives an expression that it can't resolve its own any, which only its name tells from the keyword's.
const isUnresolvedType = (type: ts.Type) =>
  "intrinsicName" in type && type.intrinsicName === "error";

const isInfinite = (domain: string | Infinite): domain is Infinite => typeof domain !== "string";

const isUnlisted = (domain: Domain | Infinite): domain is Infinite => "reason" in domain;

const isInterfaceType = (type: ts.Type): type is ts.InterfaceType =>
  isObjectType(type) && (type.objectFlags & ts.ObjectFlags.ClassOrInterface) !== 0;

// HACK: only these internal fields say which type parameter a mapped type maps over.
const isMappedType = (type: ts.Type): type is MappedType =>
  isObjectType(type) && (type.objectFlags & ts.ObjectFlags.Mapped) !== 0 && "modifiersType" in type;

const isNamedTypeDeclaration = (
  node: ts.Node,
): node is ts.TypeAliasDeclaration | ts.InterfaceDeclaration | ts.ClassLikeDeclaration =>
  isTypeAliasDeclaration(node) || isInterfaceDeclaration(node) || isClassLike(node);

const isKeyOfType = (type: ts.Type): type is ts.IndexType =>
  (type.flags & ts.TypeFlags.Index) !== 0;

const hasOpenKeys = (keys: ts.Type): boolean =>
  keys.isUnionOrIntersection()
    ? keys.types.some(hasOpenKeys)
    : (keys.flags & (ts.TypeFlags.InstantiableNonPrimitive | ts.TypeFlags.Index)) !== 0;

const isOptionalProperty = (property: ts.Symbol) =>
  (property.flags & ts.SymbolFlags.Optional) !== 0;

const isTupleTarget = (type: ts.GenericType): type is ts.TupleType =>
  (type.objectFlags & ts.ObjectFlags.Tuple) !== 0;

const UNCHECKED_SETTLED_FLAGS =
  ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeVariable | ts.TypeFlags.Void;
export const ANY_TERM = '[kind |-> "any"]';

const UNBUILT_TERM: TypeTerm = {
  text: ANY_TERM,
  types: [],
  isOuterType: [],
  origins: [],
  originLevels: [],
};

const TYPE_KINDS = [
  { flag: ts.TypeFlags.Undefined | ts.TypeFlags.Void, kinds: ["undefined"] },
  { flag: ts.TypeFlags.Null, kinds: ["null"] },
  { flag: ts.TypeFlags.BooleanLike, kinds: ["boolean"] },
  { flag: ts.TypeFlags.NumberLike, kinds: ["number"] },
  { flag: ts.TypeFlags.StringLike, kinds: ["string"] },
  { flag: ts.TypeFlags.BigIntLike, kinds: ["bigint"] },
  { flag: ts.TypeFlags.ESSymbolLike, kinds: ["symbol"] },
  { flag: ts.TypeFlags.NonPrimitive, kinds: ["object", "function"] },
];

const getKindSet = (kinds: readonly string[]) =>
  `{${kinds.map((kind) => JSON.stringify(kind)).join(", ")}}`;

const getKindTerm = (kinds: readonly string[]) =>
  `[kind |-> "kind", kinds |-> ${getKindSet(kinds)}]`;

const isSubstitutionType = (type: ts.Type): type is ts.SubstitutionType =>
  (type.flags & ts.TypeFlags.Substitution) !== 0;

const isNoInferType = (type: ts.Type): type is ts.SubstitutionType =>
  isSubstitutionType(type) && (type.constraint.flags & ts.TypeFlags.Unknown) !== 0;

interface NodePrinter {
  printNode(hint: ts.EmitHint, node: ts.Node, sourceFile: ts.SourceFile | undefined): string;
}

const hasUnionNode = (node: ts.Node): boolean =>
  isUnionTypeNode(node) || ts.forEachChild(node, hasUnionNode) === true;

const getCollectionType = (checker: ts.TypeChecker, type: ts.Type) => {
  const declaration = type.getSymbol()?.valueDeclaration;
  const base =
    declaration !== undefined &&
    isClassLike(declaration) &&
    declaration.members.every((member) => hasModifier(member, ts.SyntaxKind.StaticKeyword))
      ? type.getBaseTypes()?.at(0)
      : undefined;
  return base !== undefined && isGlobalType(checker, base, ["Set", "Map"]) ? base : type;
};

const isSetType = (checker: ts.TypeChecker, type: ts.Type) =>
  isGlobalType(checker, getCollectionType(checker, type), ["Set", "ReadonlySet"]);

const isMapType = (checker: ts.TypeChecker, type: ts.Type) =>
  isGlobalType(checker, getCollectionType(checker, type), ["Map", "ReadonlyMap"]);

export const isLocation = (value: object) =>
  !("kind" in value) && ("line" in value || "start" in value);

const addBoundNames = (value: unknown, bound: Map<string, number>) => {
  if (typeof value !== "object" || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) addBoundNames(item, bound);
    return;
  }
  for (const key of Object.keys(value)) {
    const inner: unknown = Reflect.get(value, key);
    if (key === "pattern" && typeof inner === "object" && inner !== null) {
      const name: unknown = Reflect.get(inner, "name");
      if (typeof name === "string" && !bound.has(name)) bound.set(name, bound.size);
      const innerNames: unknown = Reflect.get(inner, "names");
      if (Array.isArray(innerNames)) {
        for (const item of innerNames) {
          if (typeof item === "string" && !bound.has(item)) bound.set(item, bound.size);
        }
      }
    }
    addBoundNames(inner, bound);
  }
};

const writeDomainKey = (
  key: string,
  value: unknown,
  bound: ReadonlyMap<string, number>,
): string | undefined => {
  if (typeof value === "string") {
    const numbered = key === "name" || key === "operator" ? bound.get(value) : undefined;
    return numbered === undefined ? JSON.stringify(value) : String(numbered);
  }
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "boolean") return String(value);
  if (typeof value !== "object") return undefined;
  if (value === null) return "null";
  if (Array.isArray(value)) {
    let text = "[";
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index];
      const numbered = key === "names" && typeof item === "string" ? bound.get(item) : undefined;
      text += `${index === 0 ? "" : ","}${numbered === undefined ? (writeDomainKey(String(index), item, bound) ?? "null") : String(numbered)}`;
    }
    return `${text}]`;
  }
  if (isLocation(value)) return undefined;
  let text = "{";
  for (const innerKey of Object.keys(value)) {
    const written = writeDomainKey(innerKey, Reflect.get(value, innerKey), bound);
    if (written === undefined) continue;
    text += `${text.length === 1 ? "" : ","}${JSON.stringify(innerKey)}:${written}`;
  }
  return `${text}}`;
};

export const getDomainKey = (domain: Expression | readonly Definition[]) => {
  const bound = new Map<string, number>();
  addBoundNames(domain, bound);
  return writeDomainKey("", domain, bound) ?? "";
};

interface FrameOptions {
  library?: Library;
  reserved?: ReadonlySet<string>;
  // The most values that TLC puts in a set, as its -maxSetSize sets it.
  setBound?: number;
  localNames?: ReadonlySet<string>;
  system?: ProgramSystem;
  react?: ReactProject;
  heldExports?: ReadonlyMap<number, string>;
  compiled?: ts.SourceFile;
  isService?: boolean;
  /** Finds the variables of the files that the entry imports, as a service does. */
  isTraced?: boolean;
  instances?: readonly ClassInstance[];
  unbuiltInstances?: ReadonlyMap<string, string>;
  limitedInstances?: ReadonlyMap<string, LimitedInstance>;
  // Whether Node runs the file as an ES module, whose bindings exist only once it loads.
  isModule?: boolean;
  isTypeChecked?: boolean;
  isLoadingTypes?: boolean;
}

export const frameModel = (source: string, fileName: string, options: FrameOptions = {}) => {
  const setBound = options.setBound ?? getSetBound();
  const system = options.system ?? getHostSystem();
  const react = options.react;
  const compiled =
    options.compiled ?? parseFile(fileName, getCompiledText(fileName, source, system));
  const isService = options.isService ?? false;
  const isEveryFileShown = isService || options.isTraced === true;
  const instances = options.instances ?? [];
  const unbuiltInstances = options.unbuiltInstances ?? new Map<string, string>();
  const program = createProgram(source, fileName.replaceAll("\\", "/"), options.library, system, {
    isLoadingTypes: options.isLoadingTypes,
    isLoadingImports: options.isTraced,
  });
  const sourceFile = program.sourceFile;
  const checker = program.checker;
  const names = createNames(new Set([...MODEL_NAMES, ...(options.reserved ?? [])]));
  const fieldNames = createNames(new Set());
  const getSymbol = createSymbolReader(checker);
  const isAwaited = (node: ts.SignatureDeclaration) =>
    (isFunctionDeclaration(node) ||
      isArrowFunction(node) ||
      isFunctionExpression(node) ||
      ts.isMethodDeclaration(node)) &&
    !isPlain(node) &&
    node.asteriskToken === undefined;
  const getCalledFunction = (node: ts.Node | undefined) => {
    const found = getAnyFunction(node);
    return found !== undefined && (isPlain(found) || isAwaited(found)) ? found : undefined;
  };
  const getTopLevelDeclaration = (symbol: ts.Symbol | undefined) => {
    const declaration =
      symbol?.declarations?.find(
        (candidate) => isFunctionDeclaration(candidate) && candidate.body !== undefined,
      ) ?? symbol?.valueDeclaration;
    if (declaration === undefined || declaration.getSourceFile() !== sourceFile) return undefined;
    if (isFunctionDeclaration(declaration) && isSourceFile(declaration.parent)) {
      return declaration;
    }
    return isVariableDeclaration(declaration) &&
      isVariableStatement(declaration.parent.parent) &&
      isSourceFile(declaration.parent.parent.parent) &&
      (declaration.parent.flags & ts.NodeFlags.Const) !== 0
      ? declaration
      : undefined;
  };
  const tags = new Map<ts.Node, Map<string, string>>(
    sourceFile.statements.map((statement) => [statement, getTags(statement)]),
  );
  for (const [statement, statementTags] of tags) {
    if (statementTags.has("symmetric") && !isTypeAliasDeclaration(statement)) {
      throw new TlaTypeScriptError("TLA.symmetric takes a type alias", statement);
    }
  }
  const symmetric = getSymmetricTypes(sourceFile, checker, tags);
  const getDeclared = (statement: ts.Statement): Declared[] => {
    if (isFunctionDeclaration(statement) && statement.body !== undefined) {
      return [
        {
          name: statement.name?.text ?? "default",
          declaration: statement,
          identifier: statement.name ?? statement,
        },
      ];
    }
    if (
      isExportAssignment(statement) &&
      statement.isExportEquals !== true &&
      getCalledFunction(statement)?.body !== undefined
    ) {
      return [{ name: "default", declaration: statement, identifier: statement }];
    }
    if (
      !isVariableStatement(statement) ||
      (ts.getCombinedModifierFlags(statement.declarationList.declarations[0]) &
        ts.ModifierFlags.Ambient) !==
        0
    ) {
      return [];
    }
    return statement.declarationList.declarations.flatMap((declaration) =>
      getBoundNames(declaration.name).map((identifier) => ({
        name: identifier.text,
        declaration,
        identifier,
      })),
    );
  };
  const declarations = sourceFile.statements.flatMap(getDeclared);
  const declaredNames = new Set(declarations.map((declared) => declared.name));
  const isLiteralObject = (symbol: ts.Symbol) => {
    const declaration = symbol.valueDeclaration;
    const initializer =
      declaration !== undefined &&
      isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined
        ? skipCasts(declaration.initializer)
        : undefined;
    const constructed =
      initializer !== undefined && isNewExpression(initializer)
        ? getSymbol(initializer.expression)
        : undefined;
    return (
      initializer !== undefined &&
      (isObjectLiteralExpression(initializer) ||
        isArrayLiteralExpression(initializer) ||
        (constructed !== undefined &&
          ["Map", "Set", "Array"].includes(constructed.name) &&
          (constructed.declarations ?? []).every(
            (inner) => inner.getSourceFile().isDeclarationFile,
          )))
    );
  };
  const shownFiles = isEveryFileShown
    ? program.sourceFiles.filter(
        (file) => file !== sourceFile && !file.fileName.includes("/node_modules/"),
      )
    : [];
  const changed = new Set<ts.Symbol>();
  const findWrites = createStateWrites(getSymbol, getWritten, ts.isSourceFile);
  const findChanged = (node: ts.Node, isInFunction: boolean): void => {
    if (isInFunction) {
      const written = getWritten(node);
      const roots = written === undefined ? [] : getWrittenRoots(written);
      const owners = findWrites(node).map((owner) => owner.name);
      for (const root of [...roots, ...owners]) {
        const found =
          isIdentifier(root) && (isEveryFileShown || declaredNames.has(root.text))
            ? getSymbol(root)
            : undefined;
        const symbol =
          isEveryFileShown && found !== undefined && (found.flags & ts.SymbolFlags.Alias) !== 0
            ? checker.getAliasedSymbol(found)
            : found;
        if (symbol !== undefined && isLiteralObject(symbol)) changed.add(symbol);
      }
    }
    ts.forEachChild(node, (child) => findChanged(child, isInFunction || isFunctionLike(node)));
  };
  findChanged(sourceFile, false);
  for (const shownFile of shownFiles) findChanged(shownFile, false);
  const isValueVariable = (node: ts.Node | undefined): node is ts.VariableDeclaration => {
    if (node === undefined || !isVariableDeclaration(node)) return false;
    const initializer = node.initializer === undefined ? undefined : skipCasts(node.initializer);
    return (
      initializer === undefined ||
      !(
        isArrowFunction(initializer) ||
        isFunctionExpression(initializer) ||
        isClassExpression(initializer)
      )
    );
  };
  const isLet = (declared: Declared) => {
    const declaration = declared.declaration;
    const symbol = getSymbol(declared.identifier);
    return (
      isValueVariable(declaration) &&
      ((declaration.parent.flags & ts.NodeFlags.Const) === 0 ||
        !isIdentifier(declaration.name) ||
        (symbol !== undefined && changed.has(symbol)))
    );
  };
  const bindings = new Map<string, string>();
  for (const declared of declarations) {
    if (!isIdentifier(declared.identifier))
      bindings.set(declared.name, getBindingName(declared.identifier));
  }
  const getName = (declared: Declared, kind: string) => {
    if (
      kind === "state variable" &&
      /^[\w$]+$/.test(declared.name) &&
      !/^\w*[A-Za-z]\w*$/.test(declared.name)
    ) {
      const taken = new Set(declarations.map((other) => other.name));
      const getRenamed = (): string => {
        const candidate = names.getFresh(declared.name);
        return taken.has(candidate) ? getRenamed() : candidate;
      };
      const renamed = getRenamed();
      bindings.set(renamed, declared.name);
      return renamed;
    }
    const name = (kind === "state variable" ? fieldNames : names).getFresh(declared.name);
    if (name !== declared.name) {
      throw new TlaTypeScriptError(
        `tla-ts can't name the ${kind} ${declared.name} in TLA+, which takes the name for its own`,
        declared.identifier,
      );
    }
    return name;
  };
  const variables = declarations.filter(isLet).map((declared) => {
    const symbol = getSymbol(declared.identifier);
    if (symbol === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't name the state variable ${declared.name}`,
        declared.declaration,
      );
    }
    return { name: getName(declared, "state variable"), symbol, declared };
  });
  const isInstance = (declared: Declared) => {
    const declaration = declared.declaration;
    if (!isVariableDeclaration(declaration) || declaration.initializer === undefined) return false;
    const initializer = skipCasts(declaration.initializer);
    const symbol = isNewExpression(initializer) ? getSymbol(initializer.expression) : undefined;
    const constructed =
      symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
        ? checker.getAliasedSymbol(symbol)
        : symbol;
    return (
      constructed?.valueDeclaration !== undefined &&
      ts.isClassLike(constructed.valueDeclaration) &&
      !constructed.valueDeclaration.getSourceFile().isDeclarationFile
    );
  };
  const shownInstances = declarations
    .filter((declared) => !isLet(declared) && isInstance(declared))
    .map((declared) => declared.name);
  const stateSymbols = new Set(variables.map((variable) => variable.symbol));
  const stateSymbolNames = new Set(variables.map((variable) => variable.declared.name));
  const getBound = (node: ts.Node | undefined): ts.Node | undefined =>
    node !== undefined &&
    (isBindingElement(node) || isObjectBindingPattern(node) || isArrayBindingPattern(node))
      ? getBound(node.parent)
      : node;
  const isStateReference = (node: ts.Expression, visited: Set<ts.Node>): boolean => {
    if (!isIdentifier(node)) return false;
    const symbol = getSymbol(node);
    if (symbol === undefined) return false;
    if (stateSymbols.has(symbol)) return true;
    const declaration = getBound(symbol.valueDeclaration);
    if (
      declaration === undefined ||
      !isVariableDeclaration(declaration) ||
      (declaration.parent.flags & ts.NodeFlags.Const) === 0 ||
      declaration.initializer === undefined ||
      visited.has(declaration)
    ) {
      return false;
    }
    visited.add(declaration);
    return isStateReference(getRoot(skipCasts(declaration.initializer)), visited);
  };
  const getWrittenState = (node: ts.Node): ts.Identifier | undefined => {
    const written = getWritten(node);
    const root =
      written === undefined
        ? undefined
        : getWrittenRoots(written).find(
            (candidate): candidate is ts.Identifier =>
              isIdentifier(candidate) && isStateReference(candidate, new Set()),
          );
    if (root !== undefined) return root;
    return findWrites(node)
      .map((found) => found.name)
      .filter(isIdentifier)
      .find((name) => isStateReference(name, new Set()));
  };
  const isContractRule = (node: ts.Node) =>
    isArrowFunction(node) && node.parameters[1]?.name.getText() === CALL_NAME;
  const rejectAssignment = (node: ts.Node): void => {
    const target = isCallExpression(node)
      ? undefined
      : ts.isDeleteExpression(node)
        ? node.expression
        : getWritten(node);
    if (
      target !== undefined &&
      (getWrittenState(node) !== undefined ||
        findWrites(node).some((owner) => isContractRule(owner.parent)))
    ) {
      throw new TlaTypeScriptError(
        `A rule may only read the state, and this one changes ${target.getText()}: write === to compare, or call a function that makes the change`,
        node,
      );
    }
    ts.forEachChild(node, rejectAssignment);
  };
  const rejectContractAssignments = (node: ts.Node): void =>
    isContractRule(node)
      ? rejectAssignment(node)
      : ts.forEachChild(node, rejectContractAssignments);
  const findWrittenState = (node: ts.Node, visited: Set<ts.Node>): ts.Identifier | undefined => {
    const written = getWrittenState(node);
    if (written !== undefined) return written;
    if (isCallExpression(node)) {
      const callee = node.expression;
      const calleeName = isIdentifier(callee)
        ? callee.text
        : isPropertyAccessExpression(callee)
          ? callee.name.text
          : undefined;
      const helper =
        calleeName !== undefined && declaredNames.has(calleeName)
          ? getTopLevelDeclaration(getSymbol(callee))
          : undefined;
      if (helper !== undefined && !visited.has(helper)) {
        visited.add(helper);
        const found = findWrittenState(helper, visited);
        if (found !== undefined) return found;
      }
    }
    return ts.forEachChild(node, (child) => findWrittenState(child, visited));
  };
  const isStateHolder = (declaration: ts.Declaration) =>
    isSourceFile(declaration) ||
    isBindingElement(declaration) ||
    (isValueVariable(declaration) &&
      ((declaration.parent.flags & ts.NodeFlags.Const) === 0 ||
        !isPrimitiveType(checker.getTypeAtLocation(declaration)))) ||
    (ts.isClassLike(declaration) &&
      declaration.members.some(
        (member) => (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static) !== 0,
      ));
  const holdsState = (declaration: ts.Declaration) => {
    const node =
      isVariableDeclaration(declaration) && declaration.initializer !== undefined
        ? skipCasts(declaration.initializer)
        : declaration;
    return ts.isClassLike(node)
      ? node.members.some(
          (member) =>
            ts.isClassStaticBlockDeclaration(member) ||
            (ts.isPropertyDeclaration(member) && hasModifier(member, ts.SyntaxKind.StaticKeyword)),
        )
      : isStateHolder(declaration);
  };
  const isImportedHolder = (declaration: ts.Declaration) =>
    declaration.getSourceFile() !== sourceFile && isStateHolder(declaration);
  const readsHolder = (
    node: ts.Node,
    visited: Set<ts.Node>,
    isHolder: (declaration: ts.Declaration) => boolean,
  ): boolean => {
    if (
      isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      return true;
    }
    if (isIdentifier(node)) {
      const symbol = getSymbol(node);
      const declaration = (
        symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
          ? checker.getAliasedSymbol(symbol)
          : symbol
      )?.valueDeclaration;
      const isAccessed = isPropertyAccessExpression(node.parent) && node.parent.expression === node;
      if (
        declaration !== undefined &&
        !visited.has(declaration) &&
        !declaration.getSourceFile().isDeclarationFile &&
        !(isSourceFile(declaration) && isAccessed) &&
        ts.findAncestor(
          declaration.parent,
          (outer) => isFunctionLike(outer) || ts.isBlock(outer) || ts.isClassLike(outer),
        ) === undefined
      ) {
        visited.add(declaration);
        if (isHolder(declaration) || readsHolder(declaration, visited, isHolder)) return true;
      }
    }
    return (
      ts.forEachChild(node, (child) => readsHolder(child, visited, isHolder) || undefined) ?? false
    );
  };
  const readsState = (node: ts.Node, visited: Set<ts.Node>): boolean => {
    if (isIdentifier(node)) {
      const text = node.text;
      const isCommonJsGlobal = text === "exports" || text === "module";
      if (
        isCommonJsGlobal ||
        ((stateSymbolNames.has(text) || declaredNames.has(text)) &&
          !(
            isPropertyAccessExpression(node.parent) &&
            node.parent.name === node &&
            !isIdentifier(node.parent.expression)
          ))
      ) {
        const symbol = getSymbol(node);
        if (symbol !== undefined && stateSymbols.has(symbol)) return true;
        if (
          isCommonJsGlobal &&
          !(symbol?.declarations ?? []).some(
            (declaration) =>
              isVariableDeclaration(declaration) ||
              isParameter(declaration) ||
              isBindingElement(declaration) ||
              isFunctionDeclaration(declaration) ||
              isClassDeclaration(declaration),
          )
        ) {
          return true;
        }
        const declaration = getTopLevelDeclaration(symbol);
        if (declaration !== undefined && !visited.has(declaration)) {
          visited.add(declaration);
          if (readsState(declaration, visited)) return true;
        }
      }
    }
    return ts.forEachChild(node, (child) => readsState(child, visited) || undefined) ?? false;
  };
  const hasThis = (node: ts.Node): boolean =>
    node.kind === ts.SyntaxKind.ThisKeyword ||
    node.kind === ts.SyntaxKind.SuperKeyword ||
    (ts.forEachChild(node, (child) => hasThis(child) || undefined) ?? false);
  const helpers = declarations.filter((declared) => !isLet(declared));
  const commonJs = getCommonJsExports(sourceFile);
  const listedNames: (readonly [ts.Symbol, string])[] = [
    ...declarations.flatMap((declared) => {
      const symbol = getSymbol(declared.identifier);
      return symbol === undefined
        ? []
        : [...commonJs.locals].flatMap((entry) =>
            entry[1] === declared.name ? [[symbol, entry[0]] as const] : [],
          );
    }),
    ...sourceFile.statements.flatMap((statement) =>
      isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.flatMap((element) => {
            const local = element.isTypeOnly
              ? undefined
              : checker.getExportSpecifierLocalTargetSymbol(element);
            return local === undefined ? [] : [[local, element.name.text] as const];
          })
        : [],
    ),
    ...sourceFile.statements.flatMap((statement) => {
      const local =
        isExportAssignment(statement) &&
        statement.isExportEquals !== true &&
        isIdentifier(statement.expression)
          ? checker.getSymbolAtLocation(statement.expression)
          : undefined;
      return local === undefined ? [] : [[local, local.name] as const];
    }),
  ];
  const getCalledSignature = (type: ts.Type, initializer?: ts.Expression) => {
    const signatures = type.getCallSignatures();
    if (signatures.length === 0) return undefined;
    const call = initializer === undefined ? undefined : skipCasts(initializer);
    const isDual =
      call !== undefined &&
      isCallExpression(call) &&
      /(^|\.)dual$/.test(call.expression.getText()) &&
      call.arguments.length === 2;
    const arity =
      isDual && isNumericLiteral(call.arguments[0]) ? Number(call.arguments[0].text) : undefined;
    const widest = signatures.reduce((found, signature) =>
      signature.getParameters().length > found.getParameters().length ? signature : found,
    );
    const value =
      arity === undefined
        ? widest
        : signatures.find((signature) => signature.getParameters().length === arity);
    if (value === undefined) return undefined;
    const shown = checker.signatureToString(value);
    const note = !isDual
      ? signatures.length === 1
        ? `its type's signature ${shown}`
        : `its signature ${shown}, of ${signatures.length}, which takes the most parameters`
      : arity !== undefined
        ? `its data-first signature ${shown}, which dual dispatches to by its arity, ${arity}`
        : `its signature ${shown}, which takes the most parameters, and which dual dispatches to by its predicate`;
    return { value, note, isArityDispatched: arity !== undefined };
  };
  const getPropertyExport = (exported: CommonJsFunction): Exported => ({
    name: exported.identifier.text,
    declaration: exported.node,
    identifier: exported.identifier,
    node: exported.node,
    body: exported.body,
    tags: getTags(exported.tagged),
    label: exported.label,
  });
  const getExportNames = (declared: Declared) => {
    const symbol = getSymbol(declared.identifier);
    return [
      ...new Set([
        ...(isExportAssignment(declared.declaration) ||
        (ts.getCombinedModifierFlags(declared.declaration) & ts.ModifierFlags.Export) !== 0
          ? [declared.name]
          : []),
        ...listedNames.flatMap((entry) => (entry[0] === symbol ? [entry[1]] : [])),
      ]),
    ];
  };
  const getExported = (declared: Declared): Exported[] => {
    const declaration = declared.declaration;
    const node = getCalledFunction(declaration);
    const statement = isVariableDeclaration(declaration) ? declaration.parent.parent : declaration;
    const statementTags = tags.get(statement) ?? getTags(statement);
    const initializer = isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    const type = isVariableDeclaration(declaration) ? declaration.type : undefined;
    const isHidden = initializer !== undefined && type !== undefined && isCast(initializer);
    if (node?.body !== undefined && !isHidden) {
      const isOverloaded =
        isFunctionDeclaration(node) &&
        (getSymbol(declared.identifier)?.declarations ?? []).some(
          (candidate) => isFunctionDeclaration(candidate) && candidate.body === undefined,
        );
      const overload = isOverloaded
        ? getCalledSignature(checker.getTypeAtLocation(declared.identifier))
        : undefined;
      const overloaded = overload?.value.getDeclaration();
      return overload === undefined || overloaded === undefined
        ? [{ ...declared, node, body: node.body, tags: statementTags }]
        : [
            {
              ...declared,
              node: overloaded,
              body: node.body,
              tags: statementTags,
              signature: overload,
            },
          ];
    }
    if (initializer === undefined) return [];
    if (type !== undefined && isFunctionTypeNode(type)) {
      return [{ ...declared, node: type, body: initializer, tags: statementTags }];
    }
    const aliased = skipCasts(initializer);
    const signature =
      type !== undefined
        ? getCalledSignature(checker.getTypeFromTypeNode(type), initializer)
        : isArrowFunction(aliased) || isFunctionExpression(aliased)
          ? undefined
          : getCalledSignature(checker.getTypeAtLocation(declared.identifier), initializer);
    const called = signature?.value.getDeclaration();
    return signature !== undefined &&
      called !== undefined &&
      (type !== undefined ||
        ((isFunctionDeclaration(called) ||
          isMethodDeclaration(called) ||
          isArrowFunction(called) ||
          isFunctionExpression(called)) &&
          called.body !== undefined))
      ? [
          {
            ...declared,
            node: called,
            body: initializer,
            tags: statementTags,
            signature,
          },
        ]
      : [];
  };
  const boundExported = helpers.flatMap((declared) => {
    const declaredNames = getExportNames(declared);
    return declaredNames.length === 0
      ? []
      : getExported(declared).flatMap((definition) =>
          declaredNames.map((name) => ({ ...definition, name })),
        );
  });
  // Node finds a module by its real path, from the real path of the file that imports it.
  const getPath = (file: ts.SourceFile) =>
    system.realpath(system.resolvePath(file.fileName)).replaceAll("\\", "/");
  const importer = getPath(sourceFile);
  const directory = importer.split("/").slice(0, -1);
  const getSpecifier = (file: ts.SourceFile) => {
    const path = getPath(file);
    if (getPathRoot(path) !== getPathRoot(importer)) return pathToFileURL(path).href;
    const target = path.split("/");
    const shared = directory.findIndex((part, position) => target[position] !== part);
    const common = shared === -1 ? directory.length : shared;
    const steps = directory.length - common;
    return `${steps === 0 ? "./" : "../".repeat(steps)}${target.slice(common).join("/")}`;
  };
  const moduleExports = createModuleExports(checker);
  const mapExports = <Mapped>(
    file: ts.SourceFile,
    path: readonly string[],
    namespaces: readonly ts.SourceFile[],
    getMapped: (binding: ExportBinding, path: string) => Mapped[],
  ): Mapped[] =>
    moduleExports.getExportedNames(file).flatMap((name) => {
      const resolution = moduleExports.resolveExport(file, name);
      if (resolution?.kind === "namespace") {
        return namespaces.includes(resolution.file)
          ? []
          : mapExports(
              resolution.file,
              [...path, name],
              [...namespaces, resolution.file],
              getMapped,
            );
      }
      return resolution?.kind !== "binding" || resolution.file.isDeclarationFile
        ? []
        : getMapped(resolution, [...path, name].join("."));
    });
  const reexported = mapExports(sourceFile, [], [sourceFile], (binding, path) =>
    binding.file === sourceFile
      ? []
      : binding.file.statements
          .flatMap(getDeclared)
          .filter((declared) => declared.name === binding.local)
          .flatMap(getExported)
          .map((definition) => ({
            ...definition,
            name: path,
            imported: { file: binding.file, name: binding.name, path },
          })),
  );
  const getInherited = (statement: ts.ClassLikeDeclaration): ClassMember[] => {
    if (getBaseName(statement) === undefined || statement.name === undefined) return [];
    const symbol = getSymbol(statement.name);
    if (symbol === undefined) return [];
    return [
      ...checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol)),
      ...checker.getPropertiesOfType(checker.getTypeOfSymbol(symbol)),
    ].flatMap((property) =>
      (property.declarations ?? []).flatMap((declaration) => {
        const parent = declaration.parent;
        const file = declaration.getSourceFile();
        return parent === statement ||
          !ts.isClassLike(parent) ||
          file.isDeclarationFile ||
          file.fileName.includes("/node_modules/")
          ? []
          : getClassMembers(parent).filter((member) => member.declaration === declaration);
      }),
    );
  };
  const memberNodes = new Map<ts.Node, Set<ts.Node>>();
  const instancesByName = new Map(instances.map((instance) => [instance.name, instance]));
  const classMembers = getExportedClasses(sourceFile).flatMap((statement) => {
    const instance = instancesByName.get(statement.name.text);
    const inherited = getInherited(statement);
    const members = [...getClassMembers(statement), ...inherited].filter(
      (member) => member.isStatic || instance !== undefined,
    );
    memberNodes.set(statement, new Set(members.map((member) => member.declaration)));
    const instanceNames = new Set(
      members.flatMap((member) => (member.isStatic ? [] : [member.name])),
    );
    return members.map((member) => ({
      member,
      statement,
      isInherited: inherited.includes(member),
      instance: member.isStatic ? undefined : instance,
      group: member.isStatic ? `${statement.name.text}'s static members` : statement.name.text,
      name: `${member.isStatic && instanceNames.has(member.name) ? "static " : ""}${statement.name.text}.${member.name}`,
    }));
  });
  const hasStaticMember = classMembers.some((found) => found.member.isStatic);
  const getMemberSignature = (found: (typeof classMembers)[number]) => {
    const owner = found.member.declaration.parent;
    const isOverloaded =
      ts.isClassLike(owner) &&
      owner.members.some(
        (other) =>
          ts.isMethodDeclaration(other) &&
          other.body === undefined &&
          hasModifier(other, ts.SyntaxKind.StaticKeyword) === found.member.isStatic &&
          other.name.getText() === found.member.declaration.name?.getText(),
      );
    const isResolved = isOverloaded || (found.isInherited && found.member.kind === "method");
    const symbol = isResolved ? getSymbol(found.statement.name) : undefined;
    const property =
      symbol &&
      checker.getPropertyOfType(
        found.member.isStatic
          ? checker.getTypeOfSymbol(symbol)
          : checker.getDeclaredTypeOfSymbol(symbol),
        found.member.name,
      );
    const signature = property && getCalledSignature(checker.getTypeOfSymbol(property));
    return signature === undefined || isOverloaded ? signature : { ...signature, note: "" };
  };
  const exported = [
    ...boundExported,
    ...reexported,
    ...Array.from(commonJs.functions.values(), getPropertyExport),
    ...classMembers.flatMap((found): Exported[] => {
      const node = found.member.node;
      const signature = getMemberSignature(found);
      const declared = signature?.value.getDeclaration();
      return !ts.isGetAccessorDeclaration(node) && node.asteriskToken !== undefined
        ? []
        : [
            {
              name: found.name,
              declaration: found.member.declaration,
              identifier: found.member.declaration.name ?? node,
              node: declared ?? node,
              body: found.member.body,
              tags: getTags(found.member.declaration),
              signature,
              method: {
                group: found.group,
                instance: found.instance,
                target: found.instance?.instance ?? found.statement.name.text,
                name: found.member.name,
                isGetter: found.member.kind === "getter",
              },
            },
          ];
    }),
  ];
  const boundDeclarations = new Set(boundExported.map((definition) => definition.declaration));
  const unplainExported = [
    ...helpers.flatMap((declared) => {
      const found = getAnyFunction(declared.declaration);
      return found?.body !== undefined &&
        found.asteriskToken !== undefined &&
        !boundDeclarations.has(declared.declaration) &&
        getExportNames(declared).length > 0
        ? [{ name: declared.name, node: found }]
        : [];
    }),
    ...classMembers.flatMap((found) => {
      const node = found.member.node;
      return !ts.isGetAccessorDeclaration(node) && node.asteriskToken !== undefined
        ? [{ name: found.name, node }]
        : [];
    }),
  ];
  const getCalleeNames = (definition: Exported) => [
    ...(isIdentifier(definition.identifier) && definition.method === undefined
      ? [definition.identifier.text]
      : []),
    ...(definition.node.name !== undefined &&
    isIdentifier(definition.node.name) &&
    definition.method === undefined
      ? [definition.node.name.text]
      : []),
  ];
  const calleeNames = new Map(
    exported.map((definition) => [definition, new Set(getCalleeNames(definition))]),
  );
  const getExportName = (base: string): string => {
    const name = names.getFresh(base);
    return options.localNames?.has(name) === true ? getExportName(base) : name;
  };
  const imported = new Map<
    string,
    { specifier: string; name: string; path: string; node: Exported["node"]; statement: ts.Node }
  >();
  const methods = new Map<string, CalledMember & { path: string; node: Exported["node"] }>();
  const exportNames = new Map<string, string>();
  for (const definition of exported) {
    const name = getExportName(definition.name);
    if (definition.imported !== undefined) {
      const binding = `$tlaTsExport${imported.size}`;
      bindings.set(name, binding);
      imported.set(binding, {
        specifier: getSpecifier(definition.imported.file),
        name: definition.imported.name,
        path: definition.imported.path,
        node: definition.node,
        statement: isVariableDeclaration(definition.declaration)
          ? definition.declaration.parent.parent
          : definition.declaration,
      });
    } else if (definition.method !== undefined) {
      const binding = `$tlaTsMethod${methods.size}`;
      bindings.set(name, binding);
      methods.set(binding, {
        ...definition.method,
        path: definition.name,
        node: definition.node,
      });
    } else if (
      isIdentifier(definition.identifier) &&
      definition.identifier.text !== definition.name
    ) {
      bindings.set(name, definition.identifier.text);
      exportNames.set(name, definition.name);
    } else if (name !== definition.name) bindings.set(name, definition.name);
    definition.name = name;
  }
  const getTag = (definition: Exported) =>
    [...definition.tags.keys()].find((candidate) => VALUE_TAGS.has(candidate));

  const findDomains = (
    types: readonly ts.Type[],
    nodes: readonly (ts.TypeNode | undefined)[],
    mask: number,
    fieldSearch: FieldSearch = {},
  ) => {
    let found = RUNGS.map((): Domain[] | Infinite => NO_DOMAINS);
    const outerMixed = flagged.mixed;
    const effectStart = domainEffects.length;
    let mixed = 0;
    for (let position = 0; position < types.length; position++) {
      const listing = getRungMask(mask, (index) => Array.isArray(found[index]));
      if (listing === 0) break;
      flagged.mixed = 0;
      const domains = findSizedDomain(types[position], listing, {
        node: nodes[position],
        isHeldOptional: fieldSearch.isHeldOptional?.(position),
        isMethod: fieldSearch.isMethod,
      });
      if (mixed !== 0) {
        const unlistable =
          getRungMask(listing, (index) => isUnlisted(domains[index])) & ~flagged.mixed;
        dropMixed(effectStart, unlistable);
        mixed &= ~unlistable;
      }
      mixed |= flagged.mixed;
      const previous = found;
      found = mapRungs(mask, [previous, domains], (index) => {
        const before = previous[index];
        if (!Array.isArray(before)) return before;
        const domain = domains[index];
        return isUnlisted(domain) ? domain : [...before, domain];
      });
    }
    flagged.mixed = outerMixed | mixed;
    return found;
  };
  const getLiteral = (type: ts.Type): string | undefined => {
    if (type.isStringLiteral()) return formatString(type.value);
    if (type.isNumberLiteral()) return isTlcInteger(type.value) ? String(type.value) : undefined;
    if (type.flags & ts.TypeFlags.BooleanLiteral) {
      return checker.typeToString(type) === "true" ? "TRUE" : "FALSE";
    }
    if (type.flags & ts.TypeFlags.Null) return "Null";
    if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return "Undefined";
    return undefined;
  };
  const getLiteralRank = (type: ts.Type) => {
    const rank = FIRST_LITERALS.indexOf(getLiteral(type) ?? "");
    if (rank !== -1) return rank;
    return type.isNumberLiteral() ? FIRST_LITERALS.length : FIRST_LITERALS.length + 1;
  };
  const getConstraint = (type: ts.Type) => {
    const constraint = checker.getBaseConstraintOfType(type);
    return constraint === undefined || constraint.flags & ts.TypeFlags.Unknown
      ? undefined
      : constraint;
  };
  const getCallback = (type: ts.Type) => {
    const signatures = type.getCallSignatures();
    return signatures.length === 1 &&
      type.getConstructSignatures().length === 0 &&
      type.getProperties().length === 0
      ? signatures[0]
      : undefined;
  };
  const getShapes = (part: ShapePart, outer: readonly ts.Type[]): readonly Shape[] => {
    if (typeof part === "string") return [part === "function" ? TAGGED_SHAPE : { kind: part }];
    if (outer.includes(part)) return [TAGGED_SHAPE];
    const getInner = (inner: ts.Type) => getShapes(inner, [...outer, part]);
    const substituted = getSubstitution(part);
    if (substituted !== undefined && substituted !== part) return getInner(substituted);
    if (part.flags & ts.TypeFlags.TypeParameter) {
      const constraint = getConstraint(part);
      return constraint === undefined ? [{ kind: "number" }] : getInner(constraint);
    }
    if (getCallback(part) !== undefined) return [TAGGED_SHAPE];
    if (part.isUnion()) return part.types.flatMap(getInner);
    if (part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Null)) {
      return [{ kind: "model" }];
    }
    if (part.flags & ts.TypeFlags.BooleanLike) return [{ kind: "boolean" }];
    if (part.flags & ts.TypeFlags.NumberLike) return [{ kind: "number" }];
    if (part.flags & ts.TypeFlags.BigIntLike) return [{ kind: "bigint" }];
    if (part.flags & ts.TypeFlags.StringLike) return [{ kind: "string" }];
    const typeArguments = isTypeReference(part) ? checker.getTypeArguments(part) : [];
    if (isSetType(checker, part)) return [{ kind: "set", rest: typeArguments[0] }];
    if (isMapType(checker, part)) {
      return [{ kind: "function", keys: typeArguments[0], rest: typeArguments[1] }];
    }
    if (checker.isArrayType(part) || isGlobalType(checker, part, ["Iterable"])) {
      return [{ kind: "function", keys: "number", rest: typeArguments[0] }];
    }
    if (getKeyedValue(part) !== undefined) return [TAGGED_SHAPE];
    const values = new Map<string, ts.Type>(
      checker.isTupleType(part)
        ? typeArguments.map((inner, position) => [String(position), inner])
        : part
            .getProperties()
            .map((property) => [property.name, checker.getTypeOfSymbol(property)]),
    );
    const isNumbered = checker.isTupleType(part) || [...values.keys()].every(isNumericKey);
    return [{ kind: "function", keys: isNumbered ? "number" : "string", values }];
  };
  const createNestingCounter = () => {
    const nestings = new Map<ts.Type, number>();
    const getInnerTypes = (type: ts.Type): readonly ts.Type[] => {
      if (type.isUnionOrIntersection()) return type.types;
      const typeArguments = getTypeArguments(type);
      const symbol = getTarget(type);
      if (typeArguments.length > 0 || symbol === undefined) return typeArguments;
      if ((symbol.flags & ts.SymbolFlags.TypeLiteral) === 0) return [];
      return [
        ...type.getProperties().map((property) => checker.getTypeOfSymbol(property)),
        ...type
          .getCallSignatures()
          .flatMap((signature) => [
            signature.getReturnType(),
            ...signature.getParameters().map((parameter) => checker.getTypeOfSymbol(parameter)),
          ]),
      ];
    };
    const countNesting = (type: ts.Type): number => {
      const known = nestings.get(type);
      if (known !== undefined) return known;
      nestings.set(type, 0);
      const nesting = getInnerTypes(type).reduce(
        (most, inner) => Math.max(most, countNesting(inner) + 1),
        0,
      );
      nestings.set(type, nesting);
      return nesting;
    };
    return countNesting;
  };
  const getCommonKind = (members: readonly ShapePart[]) => {
    const countNesting = createNestingCounter();
    const partIds = new Map<ShapePart, number>();
    const visited = new Set<string>();
    const pending = [members];
    let commonKind: ShapeKind | undefined;
    for (let parts = pending.pop(); parts !== undefined; parts = pending.pop()) {
      const uniqueParts = [...new Set(parts)];
      const ids = uniqueParts.map((part) => {
        const id = partIds.get(part) ?? partIds.size;
        partIds.set(part, id);
        return id;
      });
      const position = ids.toSorted((left, right) => left - right).join();
      if (visited.has(position)) continue;
      visited.add(position);
      if (
        uniqueParts.some(
          (part) => typeof part !== "string" && countNesting(part) > MOST_NESTED_TYPES,
        )
      ) {
        return "endless";
      }
      const shapes = uniqueParts
        .flatMap((part) => getShapes(part, []))
        .filter((shape) => shape.kind !== "model");
      const kind = shapes.length === 0 ? "model" : shapes[0].kind;
      if (shapes.some((shape) => shape.kind !== kind)) return undefined;
      commonKind ??= kind;
      const memberNames = new Set(shapes.flatMap((shape) => [...(shape.values?.keys() ?? [])]));
      const inner = [
        shapes.flatMap((shape) => shape.keys ?? []),
        shapes.flatMap((shape) => shape.rest ?? []),
        ...[...memberNames].map((name) =>
          shapes.flatMap((shape) => shape.values?.get(name) ?? shape.rest ?? []),
        ),
      ];
      pending.push(...inner.toReversed());
    }
    return commonKind;
  };
  const printer: NodePrinter = ts.createPrinter({ removeComments: true });
  const printNode = (node: ts.Node) =>
    // HACK: printNode's type asks for a source file, but typeToString prints with none.
    printer.printNode(ts.EmitHint.Unspecified, node, undefined);
  const getMemberRank = (node: ts.TypeNode) => {
    const rank = INTRINSICS.findIndex((intrinsic) => intrinsic.keyword === node.kind);
    if (rank !== -1) return rank;
    return isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword
      ? INTRINSICS.length + 1
      : node.kind === ts.SyntaxKind.UndefinedKeyword
        ? INTRINSICS.length + 2
        : INTRINSICS.length;
  };
  const sortUnions = (context: ts.TransformationContext) => (root: ts.TypeNode) => {
    const visit = (node: ts.Node): ts.Node => {
      const visited = ts.visitEachChild(node, visit, context);
      if (!isUnionTypeNode(visited)) return visited;
      const ranked = visited.types.map((member) => ({ member, rank: getMemberRank(member) }));
      const members = ranked
        .map((inner) => ({
          ...inner,
          text: ranked.some((other) => other !== inner && other.rank === inner.rank)
            ? printNode(inner.member)
            : "",
        }))
        .toSorted((left, right) => left.rank - right.rank || compareNames(left.text, right.text));
      return context.factory.updateUnionTypeNode(
        visited,
        context.factory.createNodeArray(members.map((inner) => inner.member)),
      );
    };
    return ts.visitNode(root, visit, isTypeNode);
  };
  const printType = (type: ts.Type) => {
    const node = checker.typeToTypeNode(
      type,
      undefined,
      ts.NodeBuilderFlags.AllowUniqueESSymbolType |
        ts.NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope |
        ts.NodeBuilderFlags.IgnoreErrors |
        ts.NodeBuilderFlags.NoTruncation,
    );
    if (node === undefined) return checker.typeToString(type);
    const text = printNode(
      hasUnionNode(node) ? ts.transform(node, [sortUnions]).transformed[0] : node,
    );
    return program.options.noErrorTruncation === true || text.length < MOST_TYPE_CHARACTERS
      ? text
      : `${text.slice(0, MOST_TYPE_CHARACTERS - 3)}...`;
  };
  let hasUnresolvedType = false;
  const getInfinite = (type: ts.Type, reason: string): Infinite => {
    hasUnresolvedType ||= isUnresolvedType(type);
    return { type, reason: `isn't finite: ${reason}` };
  };
  const getMessage = (infinite: Infinite) =>
    infinite.type === undefined
      ? infinite.reason
      : `${printType(infinite.type)} ${infinite.reason}`;
  const valueStore = createListedValues();
  const numberDomains = RUNGS.map((sampled) => ({
    text: sampled.numbers.text,
    size: sampled.numbers.size,
    values: valueStore.getPrimitives(
      Array.from({ length: sampled.numbers.size }, (_value, index) =>
        String(sampled.numbers.least + index),
      ),
    ),
  }));
  let rung = RUNGS[0];
  let numberRung = 0;
  let isSampling = true;
  let isMixing = false;
  let eagerRung = 0;
  const flagged = { unsure: 0, mixed: 0 };
  const getArrayDomain = (
    element: Domain,
    shortest: number,
    index: number,
    group: number,
  ): Domain => {
    const length = getBoundName("length", group);
    return {
      text: `UNION {[1..${length} -> (${element.text})] : ${length} \\in ${shortest}..${RUNGS[index].length}}`,
      size: Array.from(
        { length: RUNGS[index].length + 1 - shortest },
        (_value, count) => element.size ** (shortest + count),
      ).reduce((sum, count) => sum + count, 0),
      values: valueStore.getSequence(
        Array.from({ length: RUNGS[index].length }, () => element.values),
        shortest,
      ),
    };
  };
  const numberTypes = new Set<ts.Type>();
  const testedTypes = new Set<ts.Type>();
  const domainFrames: DomainFrame[] = [];
  const domainEffects: DomainEffect[] = [];
  const domainRows = new Map<ts.Type, DomainRowTree[]>();
  const readIds = new Map<ts.Type, number>();
  const getReadId = (read: ts.Type) => {
    const known = readIds.get(read);
    if (known !== undefined) return known;
    readIds.set(read, readIds.size);
    return readIds.size - 1;
  };
  const openCounts: number[] = [];
  const addAskedId = () => openCounts.push(0) - 1;
  const targetIds = new Map<ts.Symbol | undefined, number>();
  const getTargetId = (target: ts.Symbol | undefined) => {
    const known = targetIds.get(target);
    if (known !== undefined) return known;
    const id = addAskedId();
    targetIds.set(target, id);
    return id;
  };
  const expansionIds = new Map<ts.Type, number>();
  const expansionsByKey = new Map<ExpansionKey, Expansion[]>();
  const getExpansionId = (type: ts.Type) => {
    const known = expansionIds.get(type);
    if (known !== undefined) return known;
    const key =
      type.flags & ts.TypeFlags.TypeParameter
        ? type.getSymbol()
        : getTypeArguments(type).length > 0
          ? getTarget(type)
          : type;
    const expansions = expansionsByKey.get(key) ?? [];
    if (expansions.length === 0) expansionsByKey.set(key, expansions);
    const same = expansions.find((expansion) => isSameExpansion(expansion.type, type));
    const id = same?.id ?? addAskedId();
    if (same === undefined) expansions.push({ type, id });
    expansionIds.set(type, id);
    return id;
  };
  const rowReadTypes: ts.Type[] = [];
  const rowReadSubstitutions: (ts.Type | undefined)[] = [];
  let rowIds = new Int32Array(1024);
  let rowIdsLength = 0;
  const appendIds = (ids: readonly number[]) => {
    if (rowIdsLength + ids.length > rowIds.length) {
      const grown = new Int32Array(Math.max(rowIds.length * 2, rowIdsLength + ids.length));
      grown.set(rowIds);
      rowIds = grown;
    }
    const start = rowIdsLength;
    for (const id of ids) rowIds[rowIdsLength++] = id;
    rowIds.subarray(start, rowIdsLength).sort();
  };
  let domainOrder = 0;
  const addEffect = (effect: DomainEffect) => {
    if (domainFrames.length > 0) domainEffects.push(effect);
  };
  const boundNames: number[] = [];
  const boundIndexes: number[] = [];
  const getBoundPrefix = (name: number) => BOUND_PREFIXES[name >> RUNGS.length];
  const reserveBoundName = (name: number) => {
    boundNames.push(name);
    boundIndexes.push(names.getFreshIndex(getBoundPrefix(name)));
  };
  const markBoundName = (id: number) => `${NAME_MARK}${id}${NAME_MARK}`;
  const getBoundName = (prefix: BoundPrefix, group: number) => {
    const id = boundNames.length;
    reserveBoundName((BOUND_PREFIXES.indexOf(prefix) << RUNGS.length) | group);
    return markBoundName(id);
  };
  const copyBoundNames = (text: string, offset: number) =>
    replaceTokens(text, NAME_MARK, (token) => markBoundName(Number(token.slice(1, -1)) + offset));
  const writeBoundNames = (text: string) =>
    replaceTokens(text, NAME_MARK, (token) => {
      const id = Number(token.slice(1, -1));
      const firstName = boundNames.length - boundIndexes.length;
      return getFreshName(getBoundPrefix(boundNames[id]), boundIndexes[id - firstName]);
    });
  const hideBoundWords = (text: string) => {
    const bound = new Set<string>();
    const written = replaceTokens(text, NAME_MARK, (token) => {
      const name = writeBoundNames(token);
      bound.add(name);
      return name;
    });
    if (bound.size === 0) return written;
    return written.replaceAll(QUOTED_OR_NAME, (word) => (bound.has(word) ? NAME_MARK : word));
  };
  const hideBoundNames = (text: string) => {
    const firstName = boundNames.length - boundIndexes.length;
    let hasUnnumberedName = false;
    const hidden = text.replaceAll(QUOTED_OR_BOUND, (found) => {
      if (found.startsWith('"')) return found;
      hasUnnumberedName ||= boundIndexes[Number(found.slice(1, -1)) - firstName] === 0;
      return NAME_MARK;
    });
    return hasUnnumberedName || NUMBERED_BOUND_NAME.test(hidden) ? hideBoundWords(text) : hidden;
  };
  const assumed = RUNGS.map(() => new Set<string>());
  const getAssumed = (index: number) => [...assumed[index]].filter((note) => note !== PARTIAL_NOTE);
  const addAssumed = (group: number, note: string) => {
    for (let index = 0; index < RUNGS.length; index++) {
      if (group & (1 << index)) assumed[index].add(note);
    }
    addEffect({ kind: "note", group, note });
  };
  const dropAssumed = (mask: number, takenCounts: readonly number[], effectStart: number) => {
    for (let index = 0; index < RUNGS.length; index++) {
      const notes = assumed[index];
      if ((mask & (1 << index)) === 0 || notes.size === takenCounts[index]) continue;
      for (const note of [...notes].slice(takenCounts[index])) notes.delete(note);
    }
    for (let index = effectStart; index < domainEffects.length; index++) {
      const effect = domainEffects[index];
      if (effect.kind === "note" && effect.group & mask) {
        domainEffects[index] = { ...effect, group: effect.group & ~mask };
      }
    }
  };
  const addFlag = (kind: keyof typeof flagged, group: number) => {
    flagged[kind] |= group;
    addEffect({ kind, group });
  };
  const dropMixed = (effectStart: number, group: number) => {
    for (let index = effectStart; index < domainEffects.length; index++) {
      const effect = domainEffects[index];
      if (effect.kind === "mixed") {
        domainEffects[index] = { ...effect, group: effect.group & ~group };
      }
    }
  };
  const isMissing = (type: ts.Type) =>
    program.options.exactOptionalPropertyTypes === true &&
    (type.flags & ts.TypeFlags.Undefined) !== 0 &&
    type !== checker.getUndefinedType();
  const getReferenced = (name: ts.EntityName) => {
    const symbol = checker.getSymbolAtLocation(name);
    return symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  };
  const getWrittenNode = (node: ts.TypeNode): ts.TypeNode => {
    if (isParenthesizedTypeNode(node)) return getWrittenNode(node.type);
    const declaration = isTypeReferenceNode(node)
      ? getReferenced(node.typeName)?.declarations?.find(isTypeAliasDeclaration)
      : undefined;
    return declaration === undefined || declaration.typeParameters !== undefined
      ? node
      : getWrittenNode(declaration.type);
  };
  const findWrittenNode = (type: ts.Type, node: ts.TypeNode | undefined) => {
    const declaration =
      type.aliasTypeArguments === undefined
        ? type.aliasSymbol?.declarations?.find(isTypeAliasDeclaration)
        : undefined;
    const written = declaration?.type ?? node;
    return written === undefined ? undefined : getWrittenNode(written);
  };
  const getWrittenMembers = (node: ts.TypeNode): WrittenMember[][] => {
    const written = getWrittenNode(node);
    if (isUnionTypeNode(written)) return written.types.flatMap(getWrittenMembers);
    const type = checker.getTypeFromTypeNode(written);
    return [
      type.isUnion() ? type.types.map((member) => ({ type: member })) : [{ type, node: written }],
    ];
  };
  const getArgumentNodes = (type: ts.Type, node: ts.TypeNode | undefined) => {
    const written = findWrittenNode(type, node);
    if (written === undefined || checker.getTypeFromTypeNode(written) !== type) return [];
    const inner =
      isTypeOperatorNode(written) && written.operator === ts.SyntaxKind.ReadonlyKeyword
        ? written.type
        : written;
    if (isArrayTypeNode(inner)) return [inner.elementType];
    if (isTupleTypeNode(inner)) {
      return inner.elements.map((element) =>
        isNamedTupleMember(element) ? element.type : element,
      );
    }
    return isTypeReferenceNode(inner) &&
      ((getReferenced(inner.typeName)?.flags ?? 0) & ts.SymbolFlags.TypeAlias) === 0
      ? (inner.typeArguments ?? [])
      : [];
  };
  const findWrittenKeys = (type: ts.Type, node: ts.TypeNode | undefined) => {
    const written = node === undefined ? undefined : getWrittenNode(node);
    const argumentNodes =
      written !== undefined &&
      isTypeReferenceNode(written) &&
      type.aliasSymbol !== undefined &&
      getReferenced(written.typeName) === type.aliasSymbol
        ? (written.typeArguments ?? [])
        : (type.aliasTypeArguments ?? []).map((argument) => findWrittenNode(argument, undefined));
    const constraint = type.getSymbol()?.declarations?.find(isMappedTypeNode)
      ?.typeParameter.constraint;
    const innerNames = type.getProperties().map((property) => property.name);
    return [constraint, ...argumentNodes]
      .flatMap((candidate) =>
        candidate === undefined
          ? []
          : [
              getWrittenMembers(candidate).map((members) =>
                members.flatMap((member) =>
                  member.type.isStringLiteral() || member.type.isNumberLiteral()
                    ? [String(member.type.value)]
                    : [],
                ),
              ),
            ],
      )
      .find((keys) => innerNames.every((name) => keys.some((place) => place.includes(name))));
  };
  const getTarget = (type: ts.Type) => type.aliasSymbol ?? type.getSymbol();
  const getKeyedValue = (type: ts.Type) => {
    if (type.getProperties().length > 0 || type.getCallSignatures().length > 0) return undefined;
    const infos = checker.getIndexInfosOfType(type);
    if (infos.length > 0) {
      return infos.length === 1 && infos[0].keyType.flags & ts.TypeFlags.String
        ? infos[0].type
        : undefined;
    }
    const alias = type.aliasSymbol?.declarations?.find(isTypeAliasDeclaration);
    if (alias === undefined) return undefined;
    const mapped = alias.type;
    if (!isMappedTypeNode(mapped) || mapped.nameType !== undefined) return undefined;
    const parameters = alias.typeParameters ?? [];
    const getArgument = (node: ts.TypeNode | undefined) => {
      if (node === undefined || !isTypeReferenceNode(node) || !isIdentifier(node.typeName)) {
        return undefined;
      }
      for (let position = 0; position < parameters.length; position++) {
        if (parameters[position].name.text === node.typeName.text) {
          return type.aliasTypeArguments?.[position];
        }
      }
      return undefined;
    };
    const key = getArgument(mapped.typeParameter.constraint);
    return key !== undefined && getListed(key).flags & ts.TypeFlags.String
      ? getArgument(mapped.type)
      : undefined;
  };
  const getOwnTargets = (type: ts.Type) => [
    getTarget(type),
    ...(isTypeReference(type) ? [type.target.getSymbol()] : []),
  ];
  const getTypeArguments = (type: ts.Type) =>
    type.aliasTypeArguments ?? (isTypeReference(type) ? checker.getTypeArguments(type) : []);
  const isSameExpansion = (left: ts.Type, right: ts.Type): boolean => {
    if (left === right) return true;
    if (left.flags & right.flags & ts.TypeFlags.TypeParameter) {
      return left.getSymbol() === right.getSymbol();
    }
    const leftArguments = getTypeArguments(left);
    const rightArguments = getTypeArguments(right);
    return (
      leftArguments.length > 0 &&
      leftArguments.length === rightArguments.length &&
      getTarget(left) === getTarget(right) &&
      leftArguments.every((argument, index) => isSameExpansion(argument, rightArguments[index]))
    );
  };
  const getSpreadLists = (name: string, type: ts.Type): ConstructorParameter[][] => {
    const spread = type.flags & ts.TypeFlags.TypeParameter ? getConstraint(type) : type;
    if (spread === undefined) return [];
    return (spread.isUnion() ? spread.types : [spread]).flatMap((member) => {
      if (!isTypeReference(member) || !isTupleTarget(member.target)) {
        return member.flags & ts.TypeFlags.Any || checker.isArrayType(member) ? [[]] : [];
      }
      const target = member.target;
      return checker.getTypeArguments(member).reduce<ConstructorParameter[][]>(
        (lists, element, index) => {
          const flag = target.elementFlags[index];
          if (flag & ts.ElementFlags.Rest) return lists;
          if (flag & ts.ElementFlags.Variadic) {
            const spreads = getSpreadLists(name, element);
            return lists.flatMap((list) => spreads.map((inner) => [...list, ...inner]));
          }
          const declaration = target.labeledElementDeclarations?.[index];
          const parameter = {
            name:
              declaration !== undefined && isIdentifier(declaration.name)
                ? declaration.name.text
                : `${name}_${index}`,
            type: element,
            node: declaration?.type,
            isOptional: (flag & ts.ElementFlags.Optional) !== 0,
          };
          return lists.map((list) => [...list, parameter]);
        },
        [[]],
      );
    });
  };
  const getArgumentLists = (parameters: readonly DeclaredParameter[]) => {
    const declared = parameters.map((parameter) => ({
      name: parameter.name,
      type: parameter.type,
      node: parameter.node,
      isOptional: parameter.isOptional,
    }));
    const rest = parameters.at(-1);
    return rest?.isRest === true
      ? getSpreadLists(rest.name, rest.type).map((spread) => [...declared.slice(0, -1), ...spread])
      : [declared];
  };
  const getCandidates = (path: readonly string[], symbol: ts.Symbol): Factory[] => {
    const value = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if ((value.flags & ts.SymbolFlags.Value) === 0 || path.length > MOST_PATH_LENGTH) return [];
    const type = checker.getTypeOfSymbol(value);
    const fromSignature = (signature: ts.Signature, isNew: boolean): Factory[] =>
      getArgumentLists(
        signature.getParameters().map((parameter) => {
          const declaration = parameter.valueDeclaration;
          const node =
            declaration !== undefined && isParameter(declaration) ? declaration : undefined;
          return {
            name: parameter.name,
            type: checker.getTypeOfSymbol(parameter),
            node: node?.type,
            isRest: node?.dotDotDotToken !== undefined,
            isOptional: node !== undefined && checker.isOptionalParameter(node),
          };
        }),
      ).map((parameters) => ({
        symbol: value,
        path,
        isNew,
        parameters,
        returned: signature.getReturnType(),
        typeParameters: signature.getTypeParameters() ?? [],
        runner: undefined,
      }));
    const constructSignatures = type.getConstructSignatures();
    return [
      ...type.getCallSignatures().flatMap((signature) => fromSignature(signature, false)),
      ...constructSignatures.flatMap((signature) => fromSignature(signature, true)),
      ...(constructSignatures.length === 0
        ? []
        : type
            .getProperties()
            .filter((property) => property.name !== "prototype")
            .flatMap((property) => getCandidates([...path, property.name], property))),
    ];
  };
  const reachedModules = new Map<ts.SourceFile, ReachedModule>();
  const getReachedModule = (file: ts.SourceFile) => {
    const known = reachedModules.get(file);
    if (known !== undefined) return known;
    const module = {
      binding: `$tlaTsModule${reachedModules.size}`,
      specifier: getSpecifier(file),
    };
    reachedModules.set(file, module);
    return module;
  };
  const getConstructorGroups = () => {
    const own = [
      ...exported.flatMap((definition): Factory[] => {
        const returned = getReturnType(definition);
        const signature =
          definition.signature?.value ?? checker.getSignatureFromDeclaration(definition.node);
        return returned === undefined || definition.method !== undefined
          ? []
          : getArgumentLists(
              getParameters(definition).map((parameter) => ({
                name: parameter.name,
                type: parameter.type,
                node: parameter.node.type,
                isRest: parameter.node.dotDotDotToken !== undefined,
                isOptional: checker.isOptionalParameter(parameter.node),
              })),
            ).map((parameters) => ({
              symbol: getSymbol(definition.identifier),
              ...(definition.imported === undefined
                ? { path: [getBindingName(definition.identifier)] }
                : {
                    path: [definition.imported.name],
                    module: getReachedModule(definition.imported.file),
                  }),
              isNew: false,
              parameters,
              returned,
              typeParameters: signature?.getTypeParameters() ?? [],
              runner: undefined,
            }));
      }),
      ...sourceFile.statements.flatMap((statement) => {
        const symbol =
          isClassDeclaration(statement) &&
          statement.name !== undefined &&
          (ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Export) !== 0
            ? getSymbol(statement.name)
            : undefined;
        return symbol === undefined ? [] : getCandidates([symbol.name], symbol);
      }),
    ];
    const bound = new Set(
      compiled.statements.flatMap((statement) => {
        const clause = isImportDeclaration(statement) ? statement.importClause : undefined;
        const importBindings = clause?.namedBindings;
        return [
          ...(clause?.name === undefined ? [] : [clause.name.text]),
          ...(importBindings === undefined
            ? []
            : isNamespaceImport(importBindings)
              ? [importBindings.name.text]
              : importBindings.elements.map((element) => element.name.text)),
        ];
      }),
    );
    const statementImports = sourceFile.statements.map((statement) => {
      const clause = isImportDeclaration(statement) ? statement.importClause : undefined;
      if (clause === undefined || clause.isTypeOnly) return [];
      const importBindings = clause.namedBindings;
      const named =
        importBindings !== undefined && isNamedImports(importBindings)
          ? importBindings.elements
              .filter((element) => !element.isTypeOnly && bound.has(element.name.text))
              .map((element) => element.name)
          : [];
      const module =
        importBindings !== undefined &&
        isNamespaceImport(importBindings) &&
        bound.has(importBindings.name.text)
          ? getSymbol(importBindings.name)
          : undefined;
      const members =
        module === undefined
          ? []
          : checker
              .getExportsOfModule(checker.getAliasedSymbol(module))
              .toSorted((left, right) => getPosition(left) - getPosition(right))
              .flatMap((member) => getCandidates([module.name, member.name], member));
      return [
        ...[
          ...(clause.name === undefined || !bound.has(clause.name.text) ? [] : [clause.name]),
          ...named,
        ].flatMap((name) => {
          const symbol = getSymbol(name);
          return symbol === undefined ? [] : getCandidates([name.text], symbol);
        }),
        ...members,
      ];
    });
    const getImported = (file: ts.SourceFile, isTypeIncluded: boolean) =>
      file.statements.flatMap((statement) => {
        const specifier =
          (isImportDeclaration(statement) &&
            (isTypeIncluded || statement.importClause?.isTypeOnly !== true)) ||
          (isExportDeclaration(statement) && (isTypeIncluded || !statement.isTypeOnly))
            ? statement.moduleSpecifier
            : undefined;
        const declaration =
          specifier !== undefined && isStringLiteral(specifier) && /^\.\.?\//.test(specifier.text)
            ? checker.getSymbolAtLocation(specifier)?.valueDeclaration
            : undefined;
        return declaration !== undefined &&
          isSourceFile(declaration) &&
          !declaration.isDeclarationFile
          ? [declaration]
          : [];
      });
    const reached: ts.SourceFile[] = [];
    const visit = (file: ts.SourceFile, isTypeIncluded: boolean) => {
      for (const target of getImported(file, isTypeIncluded)) {
        if (target !== sourceFile && !reached.includes(target)) reached.push(target);
      }
    };
    visit(sourceFile, false);
    for (const file of reached) visit(file, false);
    const loaded = reached.length;
    visit(sourceFile, true);
    for (const file of reached) visit(file, true);
    const valueImports = new Map(reached.map((file) => [file, getImported(file, false)]));
    const loaders = new Set([sourceFile]);
    let isGrowing = true;
    while (isGrowing) {
      isGrowing = false;
      for (const [importer, targets] of valueImports) {
        if (!loaders.has(importer) && targets.some((target) => loaders.has(target))) {
          loaders.add(importer);
          isGrowing = true;
        }
      }
    }
    const importable = reached.filter((file, index) => index < loaded || !loaders.has(file));
    const modules = importable.map((file, index) => {
      const module = getReachedModule(file);
      const symbol = checker.getSymbolAtLocation(file);
      return (symbol === undefined ? [] : checker.getExportsOfModule(symbol))
        .filter(
          (member) =>
            index < loaded ||
            ((member.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(member) : member)
              .flags &
              ts.SymbolFlags.Class) !==
              0,
        )
        .toSorted((left, right) => getPosition(left) - getPosition(right))
        .flatMap((member) =>
          getCandidates([member.name], member).map((constructor) => ({ ...constructor, module })),
        );
    });
    const groups = [own, ...statementImports, ...modules];
    const runners = [own, ...statementImports].flat().filter((constructor) => {
      const parameter = constructor.parameters.at(0);
      return (
        !constructor.isNew &&
        constructor.parameters.length === 1 &&
        parameter !== undefined &&
        constructor.typeParameters.includes(constructor.returned) &&
        getTypeArguments(parameter.type).at(0) === constructor.returned
      );
    });
    const getRun = (constructor: Factory): Factory[] => {
      const given = getTypeArguments(constructor.returned);
      const runner = runners.find((candidate) => {
        const taken = candidate.parameters[0].type;
        return (
          getTarget(taken) === getTarget(constructor.returned) &&
          getTypeArguments(taken).length === given.length &&
          getTypeArguments(taken).every(
            (argument, position) =>
              candidate.typeParameters.includes(argument) ||
              checker.isTypeAssignableTo(given[position], argument),
          )
        );
      });
      return runner === undefined || given.length === 0
        ? []
        : [{ ...constructor, returned: given[0], runner }];
    };
    return groups.map((group) => [...group, ...group.flatMap(getRun)]);
  };
  const getPosition = (symbol: ts.Symbol) => {
    const declaration = (
      symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    ).declarations?.[0];
    return declaration === undefined ? 0 : declaration.getStart();
  };
  const getSubstitutionEnd = (type: ts.Type) => {
    const seen = new Set<ts.Type>();
    let current = type;
    while (
      (current.flags & ts.TypeFlags.TypeParameter || isNoInferType(current)) &&
      !seen.has(current)
    ) {
      seen.add(current);
      const substituted = getSubstitution(current);
      if (substituted === undefined) return { type: current, isOpen: true };
      current = substituted;
    }
    return { type: current, isOpen: false };
  };
  const getListed = (type: ts.Type) => {
    const end = getSubstitutionEnd(type);
    return end.isOpen ? (getConstraint(end.type) ?? end.type) : end.type;
  };
  const getGivenArguments = (returned: ts.Type, type: ts.Type) =>
    getTarget(returned) === getTarget(type)
      ? getTypeArguments(returned)
      : isTypeReference(returned) && returned.target.getSymbol() === getTarget(type)
        ? checker.getTypeArguments(returned)
        : undefined;
  const getInstantiation = (constructor: Constructor, type: ts.Type) => {
    const returned = constructor.returned;
    const given = getGivenArguments(returned, type);
    if (given === undefined) {
      return checker.isTypeAssignableTo(returned, type) ? new Map<ts.Type, ts.Type>() : undefined;
    }
    const wanted = getTypeArguments(type);
    if (given.length !== wanted.length) return undefined;
    const isIn = (position: number) => {
      const declared = getTarget(type)?.declarations?.find(
        (declaration) =>
          isInterfaceDeclaration(declaration) ||
          isTypeAliasDeclaration(declaration) ||
          isClassDeclaration(declaration),
      );
      const parameter = declared?.typeParameters?.[position];
      return parameter !== undefined && hasModifier(parameter, ts.SyntaxKind.InKeyword);
    };
    const instantiation = new Map<ts.Type, ts.Type>();
    for (let position = 0; position < given.length; position++) {
      const argument = given[position];
      const target = wanted[position];
      if (!constructor.typeParameters.includes(argument)) {
        const end = getSubstitutionEnd(target);
        const targetListed = end.isOpen ? (getConstraint(end.type) ?? end.type) : target;
        if (
          !checker.isTypeAssignableTo(argument, targetListed) ||
          (isIn(position) && !checker.isTypeAssignableTo(targetListed, argument))
        ) {
          return undefined;
        }
        continue;
      }
      const known = instantiation.get(argument);
      const constraint = getConstraint(argument);
      if (
        (constraint !== undefined && !checker.isTypeAssignableTo(getListed(target), constraint)) ||
        (known !== undefined && known !== target)
      ) {
        return undefined;
      }
      instantiation.set(argument, target);
    }
    return instantiation;
  };
  const hasDeferredPart = (type: ts.Type, seen: Set<ts.Type>): boolean => {
    if (seen.has(type) || type.flags & ts.TypeFlags.TypeParameter) return false;
    seen.add(type);
    if (type.flags & ts.TypeFlags.Instantiable) return true;
    if (type.isUnionOrIntersection()) {
      return type.types.some((member) => hasDeferredPart(member, seen));
    }
    if (getTypeArguments(type).some((argument) => hasDeferredPart(argument, seen))) return true;
    return (
      isObjectType(type) &&
      (type.objectFlags & (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped)) !== 0 &&
      (type
        .getProperties()
        .some((property) => hasDeferredPart(checker.getTypeOfSymbol(property), seen)) ||
        type
          .getCallSignatures()
          .some(
            (signature) =>
              hasDeferredPart(signature.getReturnType(), seen) ||
              signature.parameters.some((parameter) =>
                hasDeferredPart(checker.getTypeOfSymbol(parameter), seen),
              ),
          ))
    );
  };
  const isCovered = (type: ts.Type, parts: readonly ConstructedPart[]) => {
    const open = getTypeArguments(type).flatMap((target, position) => {
      const end = getSubstitutionEnd(target);
      const constraint = end.isOpen ? getConstraint(end.type) : undefined;
      if (constraint === undefined && !hasDeferredPart(end.type, new Set())) return [];
      const listed = constraint ?? getConstraint(end.type) ?? end.type;
      return [{ position, members: listed.isUnion() ? listed.types : [listed] }];
    });
    const isCoveredFrom = (index: number, left: readonly ConstructedPart[]): boolean =>
      index === open.length ||
      open[index].members.every((member) => {
        const covering = left.filter((part) => {
          const returned = part.constructor.returned;
          const argument = getGivenArguments(returned, type)?.[open[index].position];
          return argument === undefined
            ? checker.isTypeAssignableTo(type, returned)
            : (argument.flags & ts.TypeFlags.Never) !== 0 ||
                part.constructor.typeParameters.includes(argument) ||
                checker.isTypeAssignableTo(member, argument);
        });
        return covering.length > 0 && isCoveredFrom(index + 1, covering);
      });
    return isCoveredFrom(0, parts);
  };
  const isEmptied = (argument: ts.Type, target: ts.Type): boolean => {
    if (argument === target || target.flags & ts.TypeFlags.Never) return false;
    if (argument.flags & ts.TypeFlags.Never) return true;
    const targetArguments = getTypeArguments(target);
    const givenArguments = getGivenArguments(argument, target);
    if (givenArguments === undefined) return false;
    return givenArguments.some(
      (inner, position) =>
        position < targetArguments.length && isEmptied(inner, targetArguments[position]),
    );
  };
  const isFilled = (type: ts.Type, parts: readonly ConstructedPart[]) =>
    getTypeArguments(type).every((target, position) => {
      const end = getSubstitutionEnd(target).type;
      const listed = getConstraint(end) ?? end;
      return (listed.isUnion() ? listed.types : [listed]).every((member) =>
        parts.some((part) => {
          const argument = getGivenArguments(part.constructor.returned, type)?.[position];
          return (
            argument === undefined ||
            part.constructor.typeParameters.includes(argument) ||
            (!isEmptied(argument, member) && checker.isTypeAssignableTo(member, argument))
          );
        }),
      );
    });
  const listedIds = new Map<ts.Type, number>();
  let constructingCount = 0;
  let isRunAllowed = true;
  let expandingCount = 0;
  const openIds: number[] = [];
  const openId = (id: number) => {
    openIds.push(id);
    openCounts[id]++;
  };
  const closeId = () => {
    const id = openIds.pop();
    if (id !== undefined) openCounts[id]--;
  };
  const enterExpansion = (type: ts.Type) => {
    expandingCount++;
    openId(getExpansionId(type));
    openId(getTargetId(getTarget(type)));
  };
  const leaveExpansion = () => {
    expandingCount--;
    closeId();
    closeId();
  };
  const substitutions = new Map<ts.Type, Substitution>();
  const getSubstitution = (type: ts.Type): ts.Type | undefined => {
    if (isNoInferType(type)) {
      return getSubstitution(type.baseType) ?? type.baseType;
    }
    const substitution = substitutions.get(type);
    const frame = domainFrames.at(-1);
    if (
      frame !== undefined &&
      type.flags & ts.TypeFlags.TypeParameter &&
      (substitution === undefined || domainFrames.length - 1 >= substitution.level)
    ) {
      frame.reads.set(type, substitution);
    }
    return substitution?.type;
  };
  const readConstructedCut = (symbol: ts.Symbol | undefined) => {
    const frame = domainFrames[domainFrames.length - 1];
    const depth = constructingCount;
    if (depth >= MOST_CONSTRUCTED_DEPTH) {
      frame.leastConstructingCut = Math.min(frame.leastConstructingCut, depth);
    } else {
      frame.mostConstructing = Math.max(frame.mostConstructing, depth);
    }
    if (symbol === undefined) return;
    frame.asked.add(getTargetId(symbol));
  };
  const readListedCut = (id: number) => {
    const frame = domainFrames.at(-1);
    if (frame === undefined) return;
    const depth = expandingCount;
    if (depth >= MOST_NESTED_TYPES) {
      frame.leastExpandingCut = Math.min(frame.leastExpandingCut, depth);
    } else {
      frame.mostExpanding = Math.max(frame.mostExpanding, depth);
    }
    frame.asked.add(id);
  };
  const constructors = new Map<string, Constructor>();
  const keyedFields = new Map<string, Map<string, string[]>>();
  const getFieldBase = (constructor: Constructor) =>
    `${constructor.isNew ? "new_" : ""}${[...(constructor.runner?.path ?? []), ...constructor.path].join("_")}`;
  const isSameConstructor = (
    known: Constructor | undefined,
    constructor: Constructor,
  ): known is Constructor =>
    known !== undefined &&
    known.parameters.length === constructor.parameters.length &&
    known.parameters.every(
      (parameter, index) => parameter.type === constructor.parameters[index].type,
    ) &&
    known.isNew === constructor.isNew &&
    known.module?.binding === constructor.module?.binding &&
    known.path.join(".") === constructor.path.join(".") &&
    known.runner?.module?.binding === constructor.runner?.module?.binding &&
    known.runner?.path.join(".") === constructor.runner?.path.join(".");
  const getField = (constructor: Constructor, domains: readonly Omit<Domain, "values">[]) => {
    const base = getFieldBase(constructor);
    const domainKey = hideBoundNames(domains.map((domain) => domain.text).join("\n"));
    const keyed = keyedFields.get(domainKey);
    const getFree = (count: number): string => {
      const field = count === 0 ? base : `${base}_${count}`;
      const known = constructors.get(field);
      return known === undefined ||
        (keyed !== undefined &&
          [...keyed.values()].some((fields) => fields.includes(field)) &&
          isSameConstructor(known, constructor))
        ? field
        : getFree(count + 1);
    };
    const fields = keyed?.get(base);
    let match: string | undefined;
    for (const inner of fields ?? []) {
      if (isSameConstructor(constructors.get(inner), constructor)) {
        match = inner;
        break;
      }
    }
    const field = match ?? getFree(0);
    if (!constructors.has(field)) {
      if (fields !== undefined) fields.push(field);
      else if (keyed !== undefined) keyed.set(base, [field]);
      else keyedFields.set(domainKey, new Map([[base, [field]]]));
    }
    constructors.set(field, constructor);
    return field;
  };
  const deferredFields = RUNGS.map((): DeferredField[] => []);
  const fieldBases = new Map<string, string>();
  const resolvedFields = new Map<string, string>();
  const getRungField = (constructor: Constructor, domains: readonly Domain[], group: number) => {
    const index = getLowestRung(group);
    if (index === eagerRung) return getField(constructor, domains);
    const token = `${FIELD_MARK}${fieldBases.size}${FIELD_MARK}`;
    fieldBases.set(token, getFieldBase(constructor));
    addDeferred(index, { token, constructor, domains });
    return token;
  };
  const addDeferred = (index: number, deferred: DeferredField) => {
    deferredFields[index].push(deferred);
    addEffect({ kind: "field", index, deferred });
  };
  const resolveFields = (text: string) =>
    replaceTokens(text, FIELD_MARK, (token) => resolvedFields.get(token) ?? token);
  const replayFields = (fields: readonly DeferredField[]) => {
    for (const deferred of fields) {
      resolvedFields.set(
        deferred.token,
        getField(
          deferred.constructor,
          deferred.domains.map((domain) => ({ ...domain, text: resolveFields(domain.text) })),
        ),
      );
    }
  };
  const getConstruction = (type: ts.Type, mask: number): Construction => {
    const symbol = getTarget(type);
    readConstructedCut(symbol);
    if (
      constructingCount >= MOST_CONSTRUCTED_DEPTH ||
      symbol === undefined ||
      openCounts[getTargetId(symbol)] > 0 ||
      !(symbol.declarations ?? []).some(
        (declaration) => !declaration.getSourceFile().isDeclarationFile,
      )
    ) {
      return NOT_CONSTRUCTED;
    }
    const incomparable: IncomparableConstructor[] = [];
    let found = RUNGS.map(() => NO_PARTS);
    let uncoveredMask = mask;
    const addParts = (group: readonly Factory[]) => {
      const held = found;
      for (const constructor of group) {
        const missing = getRungMask(uncoveredMask, (index) =>
          held[index].every((part) => part.symbol !== constructor.symbol),
        );
        if (missing === 0) continue;
        const instantiation = getInstantiation(constructor, type);
        if (instantiation === undefined || !constructor.path.every((part) => isFieldName(part))) {
          continue;
        }
        for (const omitted of incomparable) {
          if (omitted.constructor === constructor) omitted.mask &= ~missing;
        }
        const previous = new Map(
          [...instantiation.keys()].map((key) => [key, substitutions.get(key)] as const),
        );
        for (const entry of instantiation) {
          substitutions.set(entry[0], { type: entry[1], level: domainFrames.length });
        }
        const getCalled = (count: number, calledMask: number): ConstructedPart[][] => {
          const parameters = constructor.parameters.slice(0, count);
          const last = parameters.at(-1);
          const getShorter = (shorterMask: number) =>
            last?.isOptional === true
              ? getCalled(count - 1, shorterMask)
              : RUNGS.map(() => NO_PARTS);
          if (parameters.some((parameter) => parameter.type.flags & ts.TypeFlags.Never)) {
            return getShorter(calledMask);
          }
          const takenCounts = assumed.map((notes) => notes.size);
          const effectStart = domainEffects.length;
          constructingCount++;
          openId(getTargetId(getTarget(type)));
          enterExpansion(type);
          const domains = findDomains(
            parameters.map((parameter) => parameter.type),
            parameters.map((parameter) => parameter.node),
            calledMask,
          );
          leaveExpansion();
          constructingCount--;
          closeId();
          const largeMask = getRungMask(calledMask, (index) => {
            const called = domains[index];
            return (
              Array.isArray(called) &&
              called.reduce((product, domain) => product * domain.size, 1) > setBound
            );
          });
          const shorter = largeMask === 0 ? undefined : getShorter(largeMask);
          const failedMask = getRungMask(calledMask, (index) => !Array.isArray(domains[index]));
          const incomparableMask = getRungMask(failedMask, (index) => {
            const called = domains[index];
            return !Array.isArray(called) && called.isIncomparable === true;
          });
          if (incomparableMask !== 0) incomparable.push({ constructor, mask: incomparableMask });
          if (failedMask !== 0) dropAssumed(failedMask, takenCounts, effectStart);
          const shortest = failedMask === 0 ? undefined : getShorter(failedMask);
          return mapRungs(calledMask, [domains, shorter, shortest], (index) => {
            const called = domains[index];
            if (!Array.isArray(called)) return shortest?.[index] ?? NO_PARTS;
            const fewer = shorter?.[index] ?? NO_PARTS;
            return fewer.length > 0
              ? fewer
              : [
                  {
                    symbol: constructor.symbol,
                    constructor: { ...constructor, parameters },
                    domains: called,
                  },
                ];
          });
        };
        const called = getCalled(constructor.parameters.length, missing);
        for (const entry of previous) {
          if (entry[1] === undefined) substitutions.delete(entry[0]);
          else substitutions.set(entry[0], entry[1]);
        }
        const before = found;
        const joined = mapRungs(missing, [before, called], (index) =>
          called[index].length === 0 ? before[index] : [...before[index], ...called[index]],
        );
        found = before.map((parts, index) => (missing & (1 << index) ? joined[index] : parts));
      }
      const grownMask = getRungMask(uncoveredMask, (index) => found[index] !== held[index]);
      const covered = mapRungs(grownMask, [found], (index) => isCovered(type, found[index]));
      uncoveredMask &= ~getRungMask(grownMask, (index) => covered[index]);
    };
    const addGroups = (isRun: boolean) => {
      for (const isExact of [true, false]) {
        for (const group of constructorGroups) {
          if (uncoveredMask === 0) return;
          const typeConstructors = group
            .get(symbol)
            ?.filter((constructor) => (constructor.runner !== undefined) === isRun);
          if (
            typeConstructors !== undefined &&
            typeConstructors.some((constructor) =>
              getOwnTargets(constructor.returned).includes(symbol),
            ) === isExact
          ) {
            addParts(typeConstructors);
          }
        }
      }
    };
    const isRunning = isRunAllowed;
    isRunAllowed = false;
    addGroups(false);
    isRunAllowed = isRunning;
    if (isRunning) {
      addGroups(false);
      addGroups(true);
    }
    const getLabel = (constructor: Constructor) =>
      getCallText(
        constructor,
        `(${constructor.parameters.map((parameter) => parameter.name).join(", ")})`,
      );
    const domains = mapRungs(mask, [found], (index, group) => {
      const parts = found[index];
      if (parts.length === 0) return undefined;
      const omitted = [
        ...new Set(
          incomparable.flatMap((left) =>
            left.mask & (1 << index) ? [getLabel(left.constructor)] : [],
          ),
        ),
      ];
      addAssumed(
        group,
        `${checker.typeToString(type)} := ${parts.map((part) => getLabel(part.constructor)).join(", ")}${omitted.length === 0 ? "" : `, without ${omitted.join(", ")}, whose arguments mix values that TLC can't compare`}`,
      );
      if ((uncoveredMask & (1 << index)) === 0 && !isFilled(type, parts)) {
        addAssumed(group, PARTIAL_NOTE);
      }
      const texts = parts.map((part) => {
        const bound = part.domains.map(() => getBoundName("argument", group));
        const record = `[constructed |-> [${getRungField(part.constructor, part.domains, group)} |-> <<${bound.join(", ")}>>]]`;
        return bound.length === 0
          ? `{${record}}`
          : `{${record} : ${bound.map((name, position) => `${name} \\in (${part.domains[position].text})`).join(", ")}}`;
      });
      return {
        text: texts.map((text) => `(${text})`).join(" \\cup "),
        size: parts.reduce(
          (sum, part) => sum + part.domains.reduce((product, domain) => product * domain.size, 1),
          0,
        ),
        values: CONSTRUCTED,
        isTagged: true,
      };
    });
    return {
      domains,
      partialMask: getRungMask(uncoveredMask, (index) => found[index].length > 0),
    };
  };
  const hasMethods = (type: ts.Type): boolean =>
    type.isUnion()
      ? type.types.some(hasMethods)
      : (type.flags & ts.TypeFlags.Object) !== 0 &&
        getCallback(type) === undefined &&
        type
          .getProperties()
          .some((property) => checker.getTypeOfSymbol(property).getCallSignatures().length > 0);
  const interfaces = checker.getSymbolsInScope(sourceFile, ts.SymbolFlags.Interface);
  const dateSymbol = interfaces.find((symbol) => symbol.name === "Date");
  const abortSignalSymbol = interfaces.find((symbol) => symbol.name === "AbortSignal");
  const isBuiltInType = (type: ts.Type, symbol: ts.Symbol | undefined) =>
    symbol !== undefined &&
    type.getSymbol() === symbol &&
    (symbol.declarations ?? []).every(
      (declaration) => declaration.getSourceFile().isDeclarationFile,
    );
  const getDateDomain = (type: ts.Type, mask: number): Domain => {
    const strings = {
      text: `{${DATE_VALUES.map(formatString).join(", ")}}`,
      size: DATE_VALUES.length,
    };
    const field = getField(
      {
        path: ["globalThis", "Date"],
        isNew: true,
        parameters: [
          {
            name: "value",
            type: checker.getStringType(),
            node: undefined,
            isOptional: false,
          },
        ],
        returned: type,
        typeParameters: [],
        runner: undefined,
      },
      [strings],
    );
    addAssumed(
      mask,
      `Date := ${DATE_VALUES.map((value) => `new Date(${JSON.stringify(value)})`).join(", ")}`,
    );
    const value = getBoundName("value", mask);
    return {
      text: `{[constructed |-> [${field} |-> <<${value}>>]] : ${value} \\in ${strings.text}}`,
      size: strings.size,
      values: CONSTRUCTED,
      isTagged: true,
    };
  };
  const findSignalsParameter = (symbol: ts.Symbol) =>
    checker
      .getTypeOfSymbol(symbol)
      .getProperties()
      .filter((property) => property.name === "any")
      .flatMap((property) => checker.getTypeOfSymbol(property).getCallSignatures())
      .flatMap((signature) => signature.getParameters())
      .at(0);
  const getAbortSignalDomain = (type: ts.Type, signals: ts.Symbol, mask: number): Domain => {
    const getCalled = (
      name: string,
      parameter: BoundPrefix,
      parameterType: ts.Type,
      values: string,
    ) => {
      const field = getField(
        {
          path: ["globalThis", "AbortSignal", name],
          isNew: false,
          parameters: [
            {
              name: parameter,
              type: parameterType,
              node: undefined,
              isOptional: false,
            },
          ],
          returned: type,
          typeParameters: [],
          runner: undefined,
        },
        [{ text: values, size: 1 }],
      );
      const bound = getBoundName(parameter, mask);
      return `({[constructed |-> [${field} |-> <<${bound}>>]] : ${bound} \\in ${values}})`;
    };
    addAssumed(mask, 'AbortSignal := AbortSignal.any([]), AbortSignal.abort("aborted")');
    return {
      text: `${getCalled("any", "signals", checker.getTypeOfSymbol(signals), "{<<>>}")} \\cup ${getCalled("abort", "reason", checker.getStringType(), '{"aborted"}')}`,
      size: 2,
      values: CONSTRUCTED,
      isTagged: true,
    };
  };
  const isValidRow = (row: DomainRow) => {
    for (let index = row.readsStart; index < row.readsEnd; index++) {
      if (substitutions.get(rowReadTypes[index])?.type !== rowReadSubstitutions[index]) {
        return false;
      }
    }
    for (const id of openIds) {
      if (
        hasId(rowIds, row.askedStart, row.openStart, id) &&
        !hasId(rowIds, row.openStart, row.openEnd, id)
      ) {
        return false;
      }
    }
    for (let index = row.openStart; index < row.openEnd; index++) {
      if (openCounts[rowIds[index]] === 0) return false;
    }
    return (
      (row.mostExpanding === undefined || expandingCount + row.mostExpanding < MOST_NESTED_TYPES) &&
      (row.leastExpandingCut === undefined ||
        expandingCount + row.leastExpandingCut >= MOST_NESTED_TYPES) &&
      (row.mostConstructing === undefined ||
        constructingCount + row.mostConstructing < MOST_CONSTRUCTED_DEPTH) &&
      (row.leastConstructingCut === undefined ||
        constructingCount + row.leastConstructingCut >= MOST_CONSTRUCTED_DEPTH)
    );
  };
  const addRead = (
    frame: DomainFrame,
    level: number,
    read: ts.Type,
    substitution: Substitution | undefined,
  ) => {
    if (substitution === undefined || level >= substitution.level) {
      frame.reads.set(read, substitution);
    }
  };
  const addDepths = (
    frame: DomainFrame,
    depths: StoredDepths,
    expandingDepth: number,
    constructingDepth: number,
  ) => {
    if (depths.mostExpanding !== undefined) {
      frame.mostExpanding = Math.max(frame.mostExpanding, expandingDepth + depths.mostExpanding);
    }
    if (depths.leastExpandingCut !== undefined) {
      frame.leastExpandingCut = Math.min(
        frame.leastExpandingCut,
        expandingDepth + depths.leastExpandingCut,
      );
    }
    if (depths.mostConstructing !== undefined) {
      frame.mostConstructing = Math.max(
        frame.mostConstructing,
        constructingDepth + depths.mostConstructing,
      );
    }
    if (depths.leastConstructingCut !== undefined) {
      frame.leastConstructingCut = Math.min(
        frame.leastConstructingCut,
        constructingDepth + depths.leastConstructingCut,
      );
    }
  };
  const copyDomainNames = (domain: Domain, offset: number) =>
    domain.text.includes(NAME_MARK)
      ? { ...domain, text: copyBoundNames(domain.text, offset) }
      : domain;
  const findValidRow = (rows: readonly DomainRow[], earliest: DomainRow | undefined) => {
    for (const row of rows) {
      if (earliest !== undefined && row.order > earliest.order) return earliest;
      if (isValidRow(row)) return row;
    }
    return earliest;
  };
  const findRow = (
    node: DomainRowNode,
    lastRead: number,
    earliest: DomainRow | undefined,
  ): DomainRow | undefined => {
    let found = findValidRow(node.rows, earliest);
    if (node.next === undefined) return found;
    for (const [read, substitution] of substitutions) {
      const id = getReadId(read);
      const child = id > lastRead ? node.next.get(read)?.get(substitution.type) : undefined;
      if (child !== undefined) found = findRow(child, id, found);
    }
    return found;
  };
  const replayRow = (row: DomainRow) => {
    const parent = domainFrames.at(-1);
    if (parent !== undefined) {
      for (let index = row.readsStart; index < row.readsEnd; index++) {
        const read = rowReadTypes[index];
        addRead(parent, domainFrames.length - 1, read, substitutions.get(read));
      }
      for (let index = row.askedStart; index < row.openStart; index++) {
        parent.asked.add(rowIds[index]);
      }
      addDepths(parent, row, expandingCount, constructingCount);
    }
    const offset = boundNames.length - row.firstName;
    for (let index = row.firstName; index < row.endName; index++) {
      reserveBoundName(boundNames[index]);
    }
    for (const effect of row.effects) {
      if (effect.kind === "note") {
        addAssumed(effect.group, copyBoundNames(effect.note, offset));
      } else if (effect.kind === "field") {
        addDeferred(effect.index, {
          ...effect.deferred,
          domains: effect.deferred.domains.map((domain) => copyDomainNames(domain, offset)),
        });
      } else {
        addFlag(effect.kind, effect.group);
      }
    }
    const copied = new Map<Domain | Infinite, Domain | Infinite>();
    return row.found.map((domain) => {
      const known = copied.get(domain);
      if (known !== undefined) return known;
      const copy = isUnlisted(domain) ? domain : copyDomainNames(domain, offset);
      copied.set(domain, copy);
      return copy;
    });
  };
  const findSizedDomain = (
    type: ts.Type,
    mask: number,
    search: DomainSearch = {},
  ): (Domain | Infinite)[] => {
    const isHeldOptional = search.isHeldOptional ?? false;
    const isMethod = search.isMethod ?? false;
    const getTree = () =>
      domainRows
        .get(type)
        ?.find(
          (tree) =>
            tree.mask === mask &&
            tree.node === search.node &&
            tree.isHeldOptional === isHeldOptional &&
            tree.isMethod === isMethod &&
            tree.props === search.props &&
            tree.isSampling === isSampling &&
            tree.isMixing === isMixing &&
            tree.eagerRung === eagerRung &&
            tree.numberRung === numberRung &&
            tree.isRunAllowed === isRunAllowed,
        );
    const root = getTree();
    const row = root === undefined ? undefined : findRow(root, -1, undefined);
    if (row !== undefined) return replayRow(row);
    const expandingDepth = expandingCount;
    const constructingDepth = constructingCount;
    const frame: DomainFrame = {
      constructingDepth,
      effectStart: domainEffects.length,
      reads: new Map(),
      asked: new Set(),
      isOuter: false,
      mostExpanding: -Infinity,
      leastExpandingCut: Infinity,
      mostConstructing: -Infinity,
      leastConstructingCut: Infinity,
    };
    domainFrames.push(frame);
    const firstName = boundNames.length;
    const found = searchSizedDomain(type, mask, search);
    domainFrames.pop();
    const parent = domainFrames.at(-1);
    if (parent !== undefined) {
      for (const read of frame.reads) addRead(parent, domainFrames.length - 1, read[0], read[1]);
      for (const id of frame.asked) parent.asked.add(id);
      addDepths(parent, frame, 0, 0);
    }
    if (!frame.isOuter) {
      const effects: DomainEffect[] = [];
      let noteGroups: Map<string, number> | undefined;
      for (let index = frame.effectStart; index < domainEffects.length; index++) {
        const effect = domainEffects[index];
        if (effect.kind === "note") {
          noteGroups ??= new Map();
          const group = noteGroups.get(effect.note) ?? 0;
          if ((effect.group & ~group) === 0) continue;
          noteGroups.set(effect.note, group | effect.group);
        }
        effects.push(effect);
      }
      const readsStart = rowReadTypes.length;
      for (const read of frame.reads) {
        rowReadTypes.push(read[0]);
        rowReadSubstitutions.push(read[1]?.type);
      }
      const asked = [...frame.asked];
      const askedStart = rowIdsLength;
      appendIds(asked);
      const openStart = rowIdsLength;
      appendIds(asked.filter((id) => openCounts[id] > 0));
      const stored: DomainRow = {
        order: domainOrder++,
        found,
        effects: effects.length === 0 ? NO_EFFECTS : effects.slice(),
        firstName,
        endName: boundNames.length,
        readsStart,
        readsEnd: rowReadTypes.length,
        askedStart,
        openStart,
        openEnd: rowIdsLength,
        mostExpanding: getStoredDepth(frame.mostExpanding, expandingDepth),
        leastExpandingCut: getStoredDepth(frame.leastExpandingCut, expandingDepth),
        mostConstructing: getStoredDepth(frame.mostConstructing, constructingDepth),
        leastConstructingCut: getStoredDepth(frame.leastConstructingCut, constructingDepth),
      };
      let tree = getTree();
      if (tree === undefined) {
        tree = {
          rows: NO_ROWS,
          next: undefined,
          mask,
          node: search.node,
          isHeldOptional,
          isMethod,
          props: search.props,
          isSampling,
          isMixing,
          eagerRung,
          numberRung,
          isRunAllowed,
        };
        const trees = domainRows.get(type);
        if (trees === undefined) domainRows.set(type, [tree]);
        else trees.push(tree);
      }
      let node: DomainRowNode = tree;
      const bound = [...frame.reads]
        .flatMap((read) => (read[1] === undefined ? [] : [[read[0], read[1].type] as const]))
        .toSorted((left, right) => getReadId(left[0]) - getReadId(right[0]));
      for (const read of bound) {
        node.next ??= new Map();
        let byType = node.next.get(read[0]);
        if (byType === undefined) {
          byType = new Map();
          node.next.set(read[0], byType);
        }
        let child: DomainRowNode | undefined = byType.get(read[1]);
        if (child === undefined) {
          child = { rows: NO_ROWS, next: undefined };
          byType.set(read[1], child);
        }
        node = child;
      }
      node.rows = node.rows.length === 0 ? [stored] : [...node.rows, stored];
    }
    if (domainFrames.length === 0) domainEffects.length = 0;
    return found;
  };
  const searchSizedDomain = (
    type: ts.Type,
    mask: number,
    search: DomainSearch,
  ): (Domain | Infinite)[] => {
    if (isBuiltInType(type, dateSymbol) && isSampling) return getUniform(getDateDomain(type, mask));
    if (abortSignalSymbol !== undefined && isBuiltInType(type, abortSignalSymbol) && isSampling) {
      for (const frame of domainFrames) {
        if (constructingCount === 0 || frame.constructingDepth > 0) frame.isOuter = true;
      }
      const signals = constructingCount === 0 ? findSignalsParameter(abortSignalSymbol) : undefined;
      if (signals !== undefined) return getUniform(getAbortSignalDomain(type, signals, mask));
    }
    const isConstructing = hasMethods(type) && isSampling;
    const constructed = isConstructing ? getConstruction(type, mask) : NOT_CONSTRUCTED;
    const listedMask = getRungMask(
      mask,
      (index) =>
        constructed.domains[index] === undefined || (constructed.partialMask & (1 << index)) !== 0,
    );
    const takenCounts = assumed.map((notes) => notes.size);
    const effectStart = domainEffects.length;
    const expanded = listedMask === 0 ? NOT_LISTED : findListedDomain(type, listedMask, search);
    const unlistedMask = getRungMask(listedMask, (index) => isUnlisted(expanded[index]));
    const retried =
      isConstructing || !isSampling || unlistedMask === 0
        ? NOT_CONSTRUCTED
        : getConstruction(type, unlistedMask);
    const partialMask = unlistedMask & (constructed.partialMask | retried.partialMask);
    if (isConstructing && partialMask !== 0) dropAssumed(partialMask, takenCounts, effectStart);
    if (partialMask !== 0) addAssumed(partialMask, PARTIAL_NOTE);
    return mapRungs(mask, [constructed.domains, expanded, retried.domains], (index, group) => {
      const built = constructed.domains[index];
      const listed = expanded[index];
      if (built === undefined) return retried.domains[index] ?? listed;
      if ((constructed.partialMask & (1 << index)) === 0 || isUnlisted(listed)) return built;
      const listedId = listedIds.get(type) ?? listedIds.size;
      listedIds.set(type, listedId);
      const value = getBoundName("value", group);
      return {
        text: `(${built.text}) \\cup ({[listed |-> [type${listedId} |-> ${value}]] : ${value} \\in (${listed.text})})`,
        size: built.size + listed.size,
        values: valueStore.getUnion([
          built.values,
          valueStore.getTagged("listed", valueStore.getTagged(`type${listedId}`, listed.values)),
        ]),
        isTagged: true,
      };
    });
  };
  const isSampled = (type: ts.Type) =>
    (type.flags &
      (ts.TypeFlags.Any |
        ts.TypeFlags.Unknown |
        ts.TypeFlags.Number |
        ts.TypeFlags.BigInt |
        ts.TypeFlags.String)) !==
      0 ||
    ((type.flags & ts.TypeFlags.TypeParameter) !== 0 && getConstraint(type) === undefined) ||
    checker.isArrayType(type) ||
    isGlobalType(checker, type, ["Iterable"]) ||
    getKeyedValue(type) !== undefined ||
    (isTypeReference(type) &&
      isTupleTarget(type.target) &&
      type.target.elementFlags.some((flag) => (flag & ts.ElementFlags.Required) === 0));
  const findListedDomain = (
    type: ts.Type,
    mask: number,
    search: DomainSearch = {},
  ): (Domain | Infinite)[] => {
    const id = getExpansionId(type);
    readListedCut(id);
    if (openCounts[id] > 0) {
      return getUniform({ type, reason: "holds itself, so it has no end" });
    }
    if (expandingCount >= MOST_NESTED_TYPES) {
      return getUniform({
        type: undefined,
        reason: `its type nests more than ${MOST_NESTED_TYPES} types`,
      });
    }
    enterExpansion(type);
    const domains = findExpandedDomain(type, mask, search);
    leaveExpansion();
    return domains;
  };
  const getRecordLength = (
    keys: readonly string[],
    fields: readonly Domain[],
    optional: readonly number[],
    suffix: number,
  ) =>
    fields.reduce(
      (sum, field, position) =>
        sum +
        (keys[position].length +
          replaceTokens(
            writeBoundNames(field.text),
            FIELD_MARK,
            (token) => `${fieldBases.get(token) ?? ""}${"_".repeat(suffix)}`,
          ).length +
          6) *
          2 ** (optional.includes(position) ? optional.length - 1 : optional.length),
      2 ** optional.length * 8,
    );
  const findExpandedDomain = (
    type: ts.Type,
    mask: number,
    search: DomainSearch,
  ): (Domain | Infinite)[] => {
    const substituted = getSubstitution(type);
    if (substituted !== undefined && substituted !== type) {
      return findSizedDomain(substituted, mask, {
        isHeldOptional: search.isHeldOptional,
        isMethod: search.isMethod,
        props: search.props,
      });
    }
    if (!isSampling && isSampled(type)) {
      return getUniform(getInfinite(type, "tla-ts can choose only some of its values"));
    }
    if (type.flags & ts.TypeFlags.TypeParameter) {
      const constraint = getConstraint(type);
      if (constraint === undefined) numberTypes.add(type);
      const domains =
        constraint === undefined
          ? RUNGS.map((sampled) => ({
              text: `{${sampled.values.join(", ")}}`,
              size: sampled.values.length,
              values: valueStore.getPrimitives(sampled.values.map(String)),
            }))
          : findSizedDomain(constraint, mask);
      return mapRungs(mask, [domains], (index, group) => {
        const domain = domains[index];
        if (!isUnlisted(domain))
          addAssumed(group, `${checker.typeToString(type)} := ${domain.text}`);
        return domain;
      });
    }
    if (type.flags & ts.TypeFlags.Unknown) {
      addAssumed(
        mask,
        `${checker.typeToString(type)} := ${UNKNOWN_VALUES.map((value) => value.label).join(", ")}`,
      );
      const index = getBoundName("index", mask);
      return getUniform({
        text: `{[unknown |-> ${index}] : ${index} \\in 1..${UNKNOWN_VALUES.length}}`,
        size: UNKNOWN_VALUES.length,
        values: valueStore.getTagged(
          "unknown",
          valueStore.getPrimitives(UNKNOWN_VALUES.map((_value, position) => String(position + 1))),
        ),
        isTagged: true,
      });
    }
    if (type.flags & ts.TypeFlags.Boolean) {
      return getUniform({
        text: "BOOLEAN",
        size: 2,
        values: valueStore.getPrimitives(["TRUE", "FALSE"]),
      });
    }
    if (type.isUnion()) {
      const members = search.isHeldOptional
        ? type.types.filter((member) => !isMissing(member))
        : type.types;
      const writtenNode = findWrittenNode(type, search.node);
      const written = writtenNode === undefined ? [] : getWrittenMembers(writtenNode);
      const places = new Map<ts.Type, WrittenPlace>();
      for (let place = 0; place < written.length; place++) {
        for (const member of written[place]) {
          if (!places.has(member.type)) places.set(member.type, { place, node: member.node });
        }
      }
      const getPlace = (member: ts.Type) => places.get(member)?.place ?? written.length;
      const literalTypes = members
        .filter((member) => getLiteral(member) !== undefined)
        .toSorted(
          (left, right) =>
            getLiteralRank(left) - getLiteralRank(right) ||
            (left.isNumberLiteral() && right.isNumberLiteral()
              ? left.value - right.value
              : getPlace(left) - getPlace(right) ||
                compareNames(getLiteral(left) ?? "", getLiteral(right) ?? "")),
        );
      const placedTypes = members
        .filter((member) => !literalTypes.includes(member))
        .map((member) => {
          const innerNode = places.get(member)?.node;
          const rank = INTRINSICS.findIndex((intrinsic) => member.flags === intrinsic.flag);
          return {
            member,
            node: innerNode,
            place: rank === -1 ? INTRINSICS.length + getPlace(member) : rank,
          };
        });
      const otherTypes = placedTypes
        .map((placed) => ({
          ...placed,
          text:
            placed.node === undefined &&
            placedTypes.some((other) => other !== placed && other.place === placed.place)
              ? printType(placed.member)
              : "",
        }))
        .toSorted((left, right) => left.place - right.place || compareNames(left.text, right.text));
      const listedOthers = findDomains(
        otherTypes.map((inner) => inner.member),
        otherTypes.map((inner) => inner.node),
        mask,
        { isMethod: search.isMethod },
      );
      return mapRungs(mask, [listedOthers], (index, group): Domain | Infinite => {
        const others = listedOthers[index];
        if (!Array.isArray(others)) return others;
        const enumerated = literalTypes.flatMap((member) => getLiteral(member) ?? []);
        const literals = enumerated.length > 0 ? [valueStore.getPrimitives(enumerated)] : [];
        const getUnionKind = (taggedTypes: readonly ts.Type[]) =>
          getCommonKind(
            type.types.map((member) => (taggedTypes.includes(member) ? "function" : member)),
          );
        const isTagged = (position: number) => others[position].isTagged === true;
        const taggedTypes = otherTypes.flatMap((inner, position) =>
          isTagged(position) ? [inner.member] : [],
        );
        const hasModelLiterals = enumerated.every((member) => MODEL_LITERALS.has(member));
        const isTaggedByKind =
          getUnionKind(taggedTypes) === undefined &&
          hasModelLiterals &&
          otherTypes.every(
            (inner, position) => isTagged(position) || TAGGED_KINDS.has(getValueKind(inner.member)),
          );
        const unionKind = getUnionKind(
          isTaggedByKind ? otherTypes.map((inner) => inner.member) : taggedTypes,
        );
        if (unionKind === "endless") {
          return { type, reason: "holds types that grow without end" };
        }
        const getKindTag = (position: number) => {
          const kind = getValueKind(otherTypes[position].member);
          return !isTaggedByKind || isTagged(position) || kind === "bigint" ? undefined : kind;
        };
        const values = others.map((other, position) => {
          const tag = getKindTag(position);
          return tag === undefined ? other.values : valueStore.getTagged(tag, other.values);
        });
        const areAllComparable = valueStore.areComparable([...literals, ...values]);
        const hasSharedValue = valueStore.areAmbiguous(values);
        const isMixed = unionKind === undefined;
        const isMarked = hasModelLiterals && (hasSharedValue || (!isMixed && !areAllComparable));
        const isRefused = !isMarked && !areAllComparable;
        if (isMixed && !isRefused) addFlag("mixed", group);
        if (isRefused || (isMixed && !isMixing)) {
          return {
            type,
            reason: "mixes values that TLC can't compare, such as a string and a number",
            isIncomparable: true,
          };
        }
        const tagged = others.map((other, position) => {
          const tag = isMarked
            ? `${getValueKind(otherTypes[position].member)}${position + 1}`
            : getKindTag(position);
          if (tag === undefined) return other;
          const value = getBoundName(isMarked ? "marked_value" : "value", group);
          return {
            text: `{[${tag} |-> ${value}] : ${value} \\in (${other.text})}`,
            size: other.size,
            values: valueStore.getTagged(tag, other.values),
          };
        });
        return {
          text: [
            ...(enumerated.length > 0 ? [`{${enumerated.join(", ")}}`] : []),
            ...tagged.map((other) => other.text),
          ]
            .map((domain) => `(${domain})`)
            .join(" \\cup "),
          size: tagged.reduce((size, other) => size + other.size, enumerated.length),
          values: valueStore.getUnion([...literals, ...tagged.map((other) => other.values)]),
        };
      });
    }
    const literal = getLiteral(type);
    if (literal !== undefined) {
      return getUniform({
        text: `{${literal}}`,
        size: 1,
        values: valueStore.getPrimitives([literal]),
      });
    }
    if (type.isNumberLiteral()) {
      return getUniform({
        type,
        reason: Number.isInteger(type.value)
          ? "is outside the 32-bit integers that TLC lists"
          : "isn't an integer, and tla-ts lists only integers",
      });
    }
    const bigint = type.isLiteral() && typeof type.value === "object" ? type.value : undefined;
    if (bigint !== undefined) {
      const value = Number(`${bigint.negative ? "-" : ""}${bigint.base10Value}`);
      if (!isTlcInteger(value)) {
        return getUniform({ type, reason: "is outside the 32-bit integers that TLC lists" });
      }
      const integer = getBoundName("integer", mask);
      return getUniform({
        text: `{[bigint |-> ${integer}] : ${integer} \\in {${value}}}`,
        size: 1,
        values: valueStore.getTagged("bigint", valueStore.getPrimitives([String(value)])),
      });
    }
    if (type.flags & ts.TypeFlags.Number) return getUniform(numberDomains[numberRung]);
    if (type.flags & ts.TypeFlags.BigInt) {
      const integer = getBoundName("integer", mask);
      const integers = numberDomains[0];
      return getUniform({
        text: `{[bigint |-> ${integer}] : ${integer} \\in ${integers.text}}`,
        size: integers.size,
        values: valueStore.getTagged("bigint", integers.values),
      });
    }
    if (type.flags & ts.TypeFlags.String) {
      const texts = STRING_VALUES.map(formatString);
      return getUniform({
        text: `{${texts.join(", ")}}`,
        size: texts.length,
        values: valueStore.getPrimitives(texts),
      });
    }
    if (
      ((isSetType(checker, type) || isMapType(checker, type)) &&
        getCollectionType(checker, type) === type) ||
      checker.isTupleType(type)
    ) {
      const listedElements = findDomains(
        isTypeReference(type) ? checker.getTypeArguments(type) : [],
        getArgumentNodes(type, search.node),
        mask,
      );
      const flags =
        isTypeReference(type) && isTupleTarget(type.target) ? type.target.elementFlags : [];
      const isFixed = flags.every((flag) => (flag & ts.ElementFlags.Required) !== 0);
      const elementTypes = isTypeReference(type) ? checker.getTypeArguments(type) : [];
      const isRestShaped =
        flags.at(-1) === ts.ElementFlags.Rest &&
        flags.slice(0, -1).every((flag) => flag === ts.ElementFlags.Required) &&
        elementTypes.every((elementType) => elementType === elementTypes[0]);
      return mapRungs(
        mask,
        [listedElements, isRestShaped ? RUNGS : undefined],
        (index, group): Domain | Infinite => {
          const elements = listedElements[index];
          if (!Array.isArray(elements)) return elements;
          if (isSetType(checker, type)) {
            return {
              text: `SUBSET (${elements[0].text})`,
              size: 2 ** elements[0].size,
              values: valueStore.getSet(elements[0].values),
            };
          }
          if (isMapType(checker, type)) {
            const keys = getBoundName("keys", group);
            return {
              text: `UNION {[${keys} -> (${elements[1].text})] : ${keys} \\in SUBSET (${elements[0].text})}`,
              size: (1 + elements[1].size) ** elements[0].size,
              values: valueStore.getMap(elements[0].values, elements[1].values),
            };
          }
          if (isRestShaped && flags.length <= RUNGS[index].length + 1) {
            addAssumed(
              group,
              `tuples with a rest element as arrays up to length ${RUNGS[index].length}`,
            );
            return getArrayDomain(elements[0], flags.length - 1, index, group);
          }
          if (!isFixed) {
            return getInfinite(type, "tuples with optional or rest elements can have any length");
          }
          const size = elements.reduce((product, element) => product * element.size, 1);
          const values = valueStore.getSequence(elements.map((element) => element.values));
          if (elements.length === 0) return { text: "{<<>>}", size, values };
          if (elements.length > 1) {
            return {
              text: elements.map((element) => `(${element.text})`).join(" \\X "),
              size,
              values,
            };
          }
          const element = getBoundName("element", group);
          return { text: `{<<${element}>> : ${element} \\in (${elements[0].text})}`, size, values };
        },
      );
    }
    const isIterable = isGlobalType(checker, type, ["Iterable"]);
    if ((checker.isArrayType(type) || isIterable) && isTypeReference(type)) {
      const elements = findSizedDomain(checker.getTypeArguments(type)[0], mask, {
        node: getArgumentNodes(type, search.node)[0],
      });
      return mapRungs(mask, [elements, RUNGS], (index, group) => {
        const element = elements[index];
        if (isUnlisted(element)) return element;
        addAssumed(
          group,
          isIterable
            ? `iterables as arrays up to length ${RUNGS[index].length}`
            : `arrays up to length ${RUNGS[index].length}`,
        );
        return getArrayDomain(element, 0, index, group);
      });
    }
    const callback = getCallback(type);
    if (callback !== undefined) {
      const first = callback.getParameters().at(0);
      const declaration = first?.valueDeclaration;
      const keyType = first === undefined ? undefined : checker.getTypeOfSymbol(first);
      const listedKeys =
        declaration !== undefined && isParameter(declaration) && declaration.dotDotDotToken
          ? getUniform(
              getInfinite(
                type,
                "a callback whose first parameter is a rest parameter has no table",
              ),
            )
          : keyType === undefined
            ? getUniform({
                text: "{Undefined}",
                size: 1,
                values: valueStore.getPrimitives(["Undefined"]),
              })
            : findSizedDomain(keyType, mask);
      const keys = mapRungs(mask, [listedKeys], (index) => {
        const keyDomain = listedKeys[index];
        if (isUnlisted(keyDomain)) return keyDomain;
        const keyKind = keyType === undefined ? "model" : getCommonKind([keyType]);
        return ["model", "boolean", "number", "string"].includes(keyKind ?? "")
          ? keyDomain
          : getInfinite(type, "a callback's table takes only primitives as its first argument");
      });
      const predicate = checker.getTypePredicateOfSignature(callback);
      if (predicate?.kind === ts.TypePredicateKind.Identifier && predicate.parameterIndex === 0) {
        const tested = getTypeTerm(getListed(predicate.type));
        for (const inner of tested.types) testedTypes.add(inner);
        const guard = getInlineTypeTerm(tested.text);
        return mapRungs(mask, [keys], (index, group): Domain | Infinite => {
          const keyDomain = keys[index];
          if (isUnlisted(keyDomain)) return keyDomain;
          addAssumed(group, "type predicates as the type tests they declare");
          const table = getBoundName("table", group);
          return {
            text: `{[guard |-> ${table}] : ${table} \\in [(${keyDomain.text}) -> {${guard}}]}`,
            size: 1,
            values: valueStore.getTagged(
              "guard",
              valueStore.getTable(keyDomain.values, valueStore.getPrimitives([guard])),
            ),
          };
        });
      }
      const isPredicate = predicate !== undefined;
      const valuesMask = getRungMask(mask, (index) => !isUnlisted(keys[index]) || !isPredicate);
      const returned = callback.getReturnType();
      const isPromised =
        !search.isMethod &&
        isGlobalType(checker, returned, ["Promise"]) &&
        isTypeReference(returned);
      const listedValues =
        valuesMask === 0
          ? NOT_LISTED
          : findSizedDomain(
              isPromised ? checker.getTypeArguments(returned)[0] : returned,
              valuesMask,
            );
      return mapRungs(mask, [keys, listedValues], (index, group): Domain | Infinite => {
        const keyDomain = keys[index];
        if ((valuesMask & (1 << index)) === 0) return keyDomain;
        const values = listedValues[index];
        if (isUnlisted(values)) return values;
        const getPromised = (domain: Domain): Domain => {
          if (!isPromised) return domain;
          addAssumed(group, "promises that callbacks return as fulfilled at once");
          const inner = getBoundName("inner", group);
          return {
            text: `{[promised |-> ${inner}] : ${inner} \\in ${domain.text}}`,
            size: domain.size,
            values: valueStore.getTagged("promised", domain.values),
          };
        };
        if (isUnlisted(keyDomain)) {
          addAssumed(
            group,
            `${search.isMethod ? "methods" : "callbacks"} whose first argument no table keys as constants`,
          );
          const value = getBoundName("value", group);
          return getPromised({
            text: `{[constant |-> ${value}] : ${value} \\in (${values.text})}`,
            size: values.size,
            values: valueStore.getTagged("constant", values.values),
          });
        }
        addAssumed(
          group,
          `${search.isMethod ? "methods" : "callbacks"} as tables of ${first === undefined ? "no argument" : "their first argument"}`,
        );
        const table = getBoundName("table", group);
        return getPromised({
          text: `{[callback |-> ${table}] : ${table} \\in [(${keyDomain.text}) -> (${values.text})]}`,
          size: values.size ** keyDomain.size,
          values: valueStore.getTagged(
            "callback",
            valueStore.getTable(keyDomain.values, values.values),
          ),
        });
      });
    }
    const declared = type
      .getProperties()
      .filter((property) => search.props?.has(property.name) ?? true);
    const writtenKeys = declared.some((property) => property.declarations === undefined)
      ? (findWrittenKeys(type, search.node) ?? [])
      : undefined;
    const getKeyPlace = (name: string) => {
      const place = writtenKeys?.findIndex((members) => members.includes(name)) ?? -1;
      return place === -1 ? (writtenKeys?.length ?? 0) : place;
    };
    const properties =
      writtenKeys === undefined
        ? declared
        : declared.toSorted(
            (left, right) =>
              getKeyPlace(left.name) - getKeyPlace(right.name) ||
              compareNames(left.name, right.name),
          );
    if (search.props !== undefined && properties.length === 0) {
      return getUniform({
        text: `{[${getBoundName("field", mask)} \\in {} |-> TRUE]}`,
        size: 1,
        values: valueStore.getObject([], [], []),
      });
    }
    const keyedValue = getKeyedValue(type);
    if (keyedValue !== undefined) {
      const values = findSizedDomain(keyedValue, mask);
      return mapRungs(mask, [values, RUNGS], (index, group): Domain | Infinite => {
        const value = values[index];
        if (isUnlisted(value)) return value;
        const strings = STRING_VALUES.slice(0, RUNGS[index].length).map(formatString);
        const keys = `{${strings.join(", ")}}`;
        addAssumed(group, `string keys as ${keys}`);
        const record = getBoundName("record", group);
        const keySet = getBoundName("keys", group);
        return {
          text: `{[record |-> ${record}] : ${record} \\in UNION {[${keySet} -> (${value.text})] : ${keySet} \\in SUBSET ${keys}}}`,
          size: (1 + value.size) ** strings.length,
          values: valueStore.getTagged(
            "record",
            valueStore.getTable(valueStore.getPrimitives(strings), value.values, true),
          ),
          isTagged: true,
        };
      });
    }
    const objectTypes = type.isIntersection() ? type.types : [type];
    const isRecord =
      objectTypes.every((member) => (member.flags & ts.TypeFlags.Object) !== 0) &&
      type.getCallSignatures().length === 0 &&
      checker.getIndexInfosOfType(type).length === 0 &&
      properties.length > 0;
    if (!isRecord) {
      return getUniform(
        getInfinite(type, "use a union of literals, or records, tuples, and sets of them"),
      );
    }
    if (
      objectTypes.some((member) => {
        const declaration = member.getSymbol()?.valueDeclaration;
        return declaration !== undefined && isClassLike(declaration);
      })
    ) {
      return getUniform(getInfinite(type, "tla-ts can't list the instances of a class"));
    }
    const fieldTypes = properties.map((property) => checker.getTypeOfSymbol(property));
    const fieldNodes = properties.map((property) => {
      const innerDeclaration = property.valueDeclaration;
      return innerDeclaration !== undefined &&
        (isPropertySignature(innerDeclaration) || isPropertyDeclaration(innerDeclaration))
        ? innerDeclaration.type
        : undefined;
    });
    const isOptionalField = (position: number) =>
      (properties[position].flags & ts.SymbolFlags.Optional) !== 0;
    const getRecordCount = (fields: readonly Domain[]) =>
      fields.reduce(
        (product, field, position) =>
          product * (isOptionalField(position) ? field.size + 1 : field.size),
        1,
      );
    const listedFields = findDomains(fieldTypes, fieldNodes, mask, {
      isHeldOptional: isOptionalField,
      isMethod: true,
    });
    const outerNumbers = numberRung;
    const narrowedNumbers = RUNGS.map(() => outerNumbers);
    for (let narrower = outerNumbers + 1; narrower < RUNGS.length; narrower++) {
      const largeMask = getRungMask(mask, (index) => {
        const fields = listedFields[index];
        return Array.isArray(fields) && getRecordCount(fields) > setBound;
      });
      if (largeMask === 0) break;
      numberRung = narrower;
      const narrowed = findDomains(fieldTypes, fieldNodes, largeMask, {
        isHeldOptional: isOptionalField,
        isMethod: true,
      });
      numberRung = outerNumbers;
      let isNarrowed = false;
      for (let index = 0; index < RUNGS.length; index++) {
        const fields = narrowed[index];
        const before = listedFields[index];
        if (
          (largeMask & (1 << index)) === 0 ||
          !Array.isArray(fields) ||
          !Array.isArray(before) ||
          getRecordCount(fields) === getRecordCount(before)
        )
          continue;
        listedFields[index] = fields;
        narrowedNumbers[index] = narrower;
        isNarrowed = true;
      }
      if (!isNarrowed) break;
    }
    const keys = properties.map((property) => property.name);
    const fieldKeys = keys.map((key) => (isNumericKey(key) ? key : formatString(key)));
    const optional = properties.flatMap((property, position) =>
      property.flags & ts.SymbolFlags.Optional ? [position] : [],
    );
    return mapRungs(mask, [listedFields, narrowedNumbers], (index, group): Domain | Infinite => {
      const fields = listedFields[index];
      if (!Array.isArray(fields)) return fields;
      if (narrowedNumbers[index] !== outerNumbers) {
        const numbers = RUNGS[narrowedNumbers[index]].numbers.text;
        const count = getRecordCount(fields);
        if (count > setBound) {
          return getInfinite(
            type,
            `it has ${count.toLocaleString("en-US")} values with numbers as ${numbers}, more than the ${setBound.toLocaleString("en-US")} TLC lists`,
          );
        }
        addAssumed(group, `numbers in ${printType(type)} as ${numbers}`);
      }
      const unnamed = keys.find((key) => !isNumericKey(key) && !isFieldName(key));
      if (unnamed !== undefined) return getInfinite(type, `TLA+ can't name the field ${unnamed}`);
      const values = valueStore.getObject(fieldKeys, fields, optional);
      if (optional.length > 0 && keys.some(isNumericKey)) {
        return getInfinite(
          type,
          `the optional field ${properties[optional[0]].name} may be missing`,
        );
      }
      if (optional.length > 0) {
        if (getRecordCount(fields) > setBound) {
          return getInfinite(type, `it has more than ${setBound} values, which TLC lists at most`);
        }
        if (getRecordLength(keys, fields, optional, 0) > MOST_DOMAIN_CHARACTERS) {
          return getInfinite(
            type,
            `its ${2 ** optional.length} records' TLA+ would run past ${MOST_DOMAIN_CHARACTERS.toLocaleString("en-US")} characters`,
          );
        }
        if (getRecordLength(keys, fields, optional, MOST_FIELD_SUFFIX) > MOST_DOMAIN_CHARACTERS) {
          addFlag("unsure", group);
        }
        const parts = Array.from({ length: 2 ** optional.length }, (_value, held) => {
          const shown = keys.flatMap((_innerValue, position) => {
            const bit = optional.indexOf(position);
            return bit === -1 || held & (1 << bit) ? [position] : [];
          });
          return shown.length === 0
            ? { text: `{[${getBoundName("field", group)} \\in {} |-> TRUE]}`, size: 1 }
            : {
                text: `[${shown.map((position) => `${keys[position]} : (${fields[position].text})`).join(", ")}]`,
                size: shown.reduce((product, position) => product * fields[position].size, 1),
              };
        });
        return {
          text: parts.map((part) => `(${part.text})`).join(" \\cup "),
          size: parts.reduce((sum, part) => sum + part.size, 0),
          values,
        };
      }
      const size = fields.reduce((product, field) => product * field.size, 1);
      if (!keys.some(isNumericKey)) {
        return {
          text: `[${keys.map((key, position) => `${key} : (${fields[position].text})`).join(", ")}]`,
          size,
          values,
        };
      }
      if (
        !keys.every(isNumericKey) ||
        fieldTypes.some((fieldType) => fieldType !== fieldTypes[0])
      ) {
        return {
          type,
          reason: "has numeric keys, so every key must be a number with the same value type",
        };
      }
      return {
        text: `[{${keys
          .map(Number)
          .sort((left, right) => left - right)
          .join(", ")}} -> (${fields[0].text})]`,
        size,
        values,
      };
    });
  };
  const getListedText = (type: ts.Type, domain: Domain | Infinite): string | Infinite => {
    if (isUnlisted(domain)) return domain;
    return domain.size > setBound
      ? getInfinite(type, `it has more than ${setBound} values, which TLC lists at most`)
      : domain.text;
  };
  const findRungDomain = (type: ts.Type, search: DomainSearch = {}) => {
    eagerRung = RUNGS.indexOf(rung);
    return findSizedDomain(type, 1 << eagerRung, search)[eagerRung];
  };
  const findDomain = (type: ts.Type, search: DomainSearch) =>
    getListedText(type, findRungDomain(type, search));
  const getType = (node: ts.ParameterDeclaration | ts.VariableDeclaration) =>
    checker.getTypeAtLocation(node.name);
  const findStartDomain = (declaration: ts.VariableDeclaration) => {
    const type = getType(declaration);
    const variableNotes = assumed[RUNGS.indexOf(rung)];
    const list = () => {
      variableNotes.clear();
      return findRungDomain(type, { node: declaration.type });
    };
    flagged.mixed = 0;
    const plain = list();
    isMixing = flagged.mixed !== 0 && isUnlisted(plain);
    const listed = isMixing ? list() : plain;
    const domain =
      isMixing && !isUnlisted(listed) && listed.size > INSTANTIATED_LISTS
        ? getInfinite(
            type,
            `it has ${listed.size.toLocaleString("en-US")} values, more than the ${INSTANTIATED_LISTS.toLocaleString("en-US")} that tla-ts lists for a union of mixed values inside another union`,
          )
        : getListedText(type, listed);
    isMixing = false;
    return {
      domain: isInfinite(domain) ? domain : writeBoundNames(domain),
      taken: getAssumed(RUNGS.indexOf(rung)).map(writeBoundNames),
    };
  };
  const getDomain = (facts: ExportFacts, parameter: Parameter, index: number) => {
    const node = parameter.node;
    const domain = getListedText(parameter.type, facts.domains[index]);
    if (!isInfinite(domain)) {
      const firstName = facts.nameStarts[index];
      const group = 1 << RUNGS.indexOf(facts.rung);
      const freshIndexes = new Int32Array(facts.nameStarts[index + 1] - firstName);
      for (let position = 0; position < freshIndexes.length; position++) {
        const name = boundNames[firstName + position];
        if ((name & group) !== 0)
          freshIndexes[position] = names.getFreshIndex(getBoundPrefix(name));
      }
      return replaceTokens(resolveFields(domain), NAME_MARK, (token) => {
        const id = Number(token.slice(1, -1));
        return getFreshName(getBoundPrefix(boundNames[id]), freshIndexes[id - firstName]);
      });
    }
    const name = isIdentifier(node.name) ? node.name.text : undefined;
    if (name === undefined) throw new TlaTypeScriptError(getMessage(domain), node);
    throw new TlaTypeScriptError(
      `tla-ts can't choose every value of the parameter ${name}: ${getMessage(domain)}. Give ${name} a finite type, such as a union of literals, or records and tuples of them, or call the function from a script instead`,
      node,
    );
  };
  const keptCounts = new Map<Exported, number>();
  const keptProps = new Map<Exported, ReadonlySet<string>>();
  const contractedTypes = new Map<Exported, readonly ts.Type[]>();
  const getParameters = (definition: Exported): Parameter[] =>
    getPassedParameters(definition.node)
      .slice(0, keptCounts.get(definition))
      .map((node, index) => {
        const symbol = definition.signature?.value.getParameters()[index];
        const type =
          (node.dotDotDotToken === undefined
            ? contractedTypes.get(definition)?.[index]
            : undefined) ??
          (symbol === undefined
            ? getType(node)
            : checker.getTypeOfSymbolAtLocation(symbol, definition.declaration));
        return {
          node,
          name: node.name.getText(),
          symbol: isIdentifier(node.name) ? getSymbol(node.name) : undefined,
          type:
            node.initializer === undefined
              ? type
              : checker.getNullableType(type, ts.TypeFlags.Undefined),
          props: index === 0 ? keptProps.get(definition) : undefined,
        };
      });
  const getReturnType = (definition: Exported) =>
    definition.signature?.value.getReturnType() ??
    checker.getSignatureFromDeclaration(definition.node)?.getReturnType();
  const isSyncStarted = (definition: Exported) => {
    const node = definition.node;
    if (!isService || components.has(definition) || hooks.has(definition)) return false;
    if (!(isFunctionDeclaration(node) || isArrowFunction(node) || isFunctionExpression(node))) {
      return false;
    }
    const returnType = getReturnType(definition);
    return (
      isPlain(node) &&
      (returnType === undefined || (returnType.flags & ts.TypeFlags.BooleanLike) === 0)
    );
  };
  const isStarted = (definition: Exported) =>
    (isService && isAwaited(definition.node)) || isSyncStarted(definition);
  const primitiveTypes = [
    { kind: "boolean", type: checker.getBooleanType() },
    { kind: "number", type: checker.getNumberType() },
    { kind: "string", type: checker.getStringType() },
    { kind: "bigint", type: checker.getBigIntType() },
    { kind: "symbol", type: checker.getESSymbolType() },
  ];
  // HACK: getPropertyOfType escapes a name, so it never finds a symbol's key.
  const getSameProperty = (type: ts.Type, property: ts.Symbol) =>
    property.name.startsWith("__@")
      ? checker
          .getPropertiesOfType(type)
          .find((other) => other.escapedName === property.escapedName)
      : checker.getPropertyOfType(type, property.name);
  const hasRequiredProperties = (type: ts.Type, properties: readonly ts.Symbol[]) =>
    properties.every(
      (property) => isOptionalProperty(property) || getSameProperty(type, property) !== undefined,
    );
  const getMappedParameter = (type: MappedType): MappedParameter | undefined => {
    const node = type.getSymbol()?.declarations?.find(isMappedTypeNode);
    const written = node?.typeParameter.constraint;
    const isWhole =
      written !== undefined &&
      isTypeOperatorNode(written) &&
      written.operator === ts.SyntaxKind.KeyOfKeyword &&
      (checker.getTypeFromTypeNode(written.type).flags & ts.TypeFlags.TypeParameter) !== 0;
    const isStripped = node?.questionToken?.kind === ts.SyntaxKind.MinusToken;
    const keys = type.constraintType;
    const mappedSource =
      type.modifiersType.flags & ts.TypeFlags.Unknown && keys !== undefined && isKeyOfType(keys)
        ? keys.type
        : type.modifiersType;
    if (mappedSource.flags & ts.TypeFlags.TypeParameter) {
      return { parameter: mappedSource, isWhole, isStripped };
    }
    const inner = isMappedType(mappedSource) ? getMappedParameter(mappedSource) : undefined;
    return inner === undefined
      ? undefined
      : {
          parameter: inner.parameter,
          isWhole: isWhole && inner.isWhole,
          isStripped: isStripped || inner.isStripped,
        };
  };
  const isAssignableForSome = (
    value: ts.Type,
    type: ts.Type,
    getChosen: TypeTermRules["getChosen"],
    outer: readonly ts.Type[] = [],
    accepted: TypePair[] = [],
    steps: readonly TypePair[] = [],
  ): boolean => {
    const pair = { value, type };
    const isMemberAllowed = (inner: ts.Type, target: ts.Type) =>
      isAssignableForSome(inner, target, getChosen, [...outer, type], accepted);
    const isPartAllowed = (part: ts.Type, target: ts.Type) =>
      isAssignableForSome(part, target, getChosen, outer, accepted, [...steps, pair]);
    if (checker.isTypeAssignableTo(value, type)) return true;
    if (hasPair(steps, pair)) return false;
    if (hasPair(accepted, pair)) return true;
    if (type.flags & ts.TypeFlags.Instantiable) {
      const bound =
        (type.flags & ts.TypeFlags.TypeParameter ? getChosen(type) : undefined) ??
        getConstraint(type);
      return bound === undefined || bound === type || isPartAllowed(value, bound);
    }
    const properties = checker.getPropertiesOfType(type);
    if (isObjectType(type)) {
      const mapped = isMappedType(type) ? getMappedParameter(type) : undefined;
      if (mapped?.isWhole === true && isPartAllowed(value, mapped.parameter)) return true;
      if (!hasRequiredProperties(value, properties)) return false;
    }
    if (value.isUnion()) return value.types.every((member) => isPartAllowed(member, type));
    if (type.isUnion()) return type.types.some((member) => isPartAllowed(value, member));
    if (type.isIntersection()) return type.types.every((part) => isPartAllowed(value, part));
    if (!isObjectType(type) || value.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) {
      return false;
    }
    const symbol = type.getSymbol();
    if (symbol !== undefined && outer.filter((entry) => entry.getSymbol() === symbol).length > 2) {
      return true;
    }
    const infos = checker.getIndexInfosOfType(type);
    const valueInfos = checker.getIndexInfosOfType(value);
    const acceptedCount = accepted.push(pair) - 1;
    const isAccepted =
      (isTypeReference(value) &&
        isTypeReference(type) &&
        value.target === type.target &&
        checker
          .getTypeArguments(value)
          .every((argument, index) =>
            isMemberAllowed(argument, checker.getTypeArguments(type)[index]),
          )) ||
      (type.getConstructSignatures().length === 0 &&
        type
          .getCallSignatures()
          .every((signature) =>
            value
              .getCallSignatures()
              .some((other) => isMemberAllowed(other.getReturnType(), signature.getReturnType())),
          ) &&
        (properties.length === 0 ||
          infos.length > 0 ||
          properties.some((property) => getSameProperty(value, property) !== undefined)) &&
        properties.every((property) => {
          const other = getSameProperty(value, property);
          return (
            other === undefined ||
            isMemberAllowed(checker.getTypeOfSymbol(other), checker.getTypeOfSymbol(property))
          );
        }) &&
        infos.every((info) =>
          valueInfos.some(
            (other) => other.keyType === info.keyType && isMemberAllowed(other.type, info.type),
          ),
        ));
    if (!isAccepted) accepted.length = acceptedCount;
    return isAccepted;
  };
  const brands = new Set<string>();
  const cutLevels = new Map<string, number>();
  const isPrimitive = (type: ts.Type) => TYPE_KINDS.some((entry) => type.flags & entry.flag);
  const openRules: TypeTermRules = { known: new Map(), getChosen: () => undefined };
  const chosenRules: TypeTermRules = {
    known: new Map(),
    getChosen: (parameter) =>
      testedTypes.has(parameter)
        ? undefined
        : (getConstraint(parameter) ??
          (numberTypes.has(parameter) ? checker.getNumberType() : undefined)),
  };
  const typeTermIndexes = new Map<string, number>();
  const typeTermBodies: string[] = [];
  const getTypeTermReference = (text: string) => {
    const index = typeTermIndexes.get(text) ?? typeTermBodies.push(text) - 1;
    typeTermIndexes.set(text, index);
    return `@${index}@`;
  };
  const replaceTypeTermReferences = (text: string, getReplaced: (index: number) => string) =>
    text.replace(/@(\d+)@/g, (_match, index: string) => getReplaced(Number(index)));
  const getInlineTypeTerm = (text: string): string =>
    replaceTypeTermReferences(text, (index) => getInlineTypeTerm(typeTermBodies[index]));
  const isOverfull = (walk: TypeWalk) =>
    walk.growingTypes > MOST_GROWING_TYPES && walk.mostLevels > FEWEST_NESTED_LEVELS;
  const buildTypeTerm = (
    type: ts.Type,
    outer: readonly ts.Type[],
    walk: TypeWalk,
    isInGrowingType: boolean,
  ): TypeTerm => {
    if (isOverfull(walk)) return UNBUILT_TERM;
    const rules = walk.rules;
    for (const known of rules.known.get(type) ?? []) if (isSameOuter(known, outer)) return known;
    const typeOrigin = getTypeOrigin(type);
    const isGrowing =
      !hasNoTypeArguments(type) &&
      (isInGrowingType ||
        (typeOrigin !== undefined && countLevels(outer, typeOrigin) >= FEWEST_NESTED_LEVELS));
    if (isGrowing) walk.growingTypes++;
    const types = new Set([type]);
    const origins = new Set<TypeOrigin>();
    const getInner = (inner: ts.Type) => {
      const innerTerm = buildTypeTerm(inner, [...outer, type], walk, isGrowing);
      for (const query of innerTerm.types) if (query !== type) types.add(query);
      for (const query of innerTerm.origins) origins.add(query);
      return innerTerm.text;
    };
    const getPrimitiveKinds = () =>
      primitiveTypes.flatMap((primitive) =>
        isAssignableForSome(primitive.type, type, (parameter) => {
          types.add(parameter);
          return rules.getChosen(parameter);
        })
          ? [primitive.kind]
          : [],
      );
    const getTerms = (kind: string, members: readonly ts.Type[]) => {
      const terms = members.map(getInner);
      return kind === "union" && terms.includes(ANY_TERM)
        ? ANY_TERM
        : getTypeTermReference(`[kind |-> "${kind}", types |-> <<${terms.join(", ")}>>]`);
    };
    const isTooDeep = (origin: TypeOrigin, node: ts.Node | undefined) => {
      origins.add(origin);
      if (countLevels(outer, origin) < walk.mostLevels) return false;
      const named = ts.findAncestor(node, isNamedTypeDeclaration);
      walk.cutTypes.add(named?.name?.getText() ?? checker.typeToString(type));
      return true;
    };
    const getText = () => {
      if (
        outer.includes(type) ||
        type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.IndexedAccess)
      ) {
        return ANY_TERM;
      }
      const node = isTypeReference(type) ? type.node : undefined;
      if (node !== undefined && isTooDeep(node, node)) return ANY_TERM;
      if (type.flags & ts.TypeFlags.TypeParameter) {
        const chosen = rules.getChosen(type);
        return chosen === undefined ? ANY_TERM : getInner(chosen);
      }
      const awaited =
        type.aliasSymbol !== undefined &&
        type.aliasSymbol === checker.resolveName("Awaited", undefined, ts.SymbolFlags.Type, false)
          ? type.aliasTypeArguments?.[0]
          : undefined;
      if (awaited !== undefined && awaited.flags & ts.TypeFlags.TypeParameter) {
        const chosen = rules.getChosen(awaited);
        return chosen === undefined || isThenable(chosen) ? ANY_TERM : getInner(awaited);
      }
      if (type.flags & ts.TypeFlags.Never) return getTerms("union", []);
      if (type.isUnion()) return getTerms("union", type.types);
      if (type.isIntersection()) {
        const primitives = options.isTypeChecked === true ? type.types.filter(isPrimitive) : [];
        if (primitives.length === 0 || primitives.length === type.types.length) {
          return getTerms("all", type.types);
        }
        const isBrand = type.types.some(
          (part) => !isPrimitive(part) && checker.getPropertiesOfType(part).length > 0,
        );
        if (isBrand) walk.brands.add(checker.typeToString(type));
        for (const part of type.types) {
          if (part.flags & ts.TypeFlags.TypeParameter) types.add(part);
          const mapped = isMappedType(part) ? getMappedParameter(part) : undefined;
          if (mapped !== undefined) types.add(mapped.parameter);
        }
        return getTerms("all", primitives);
      }
      if (type.isStringLiteral()) {
        return `[kind |-> "literal", value |-> Str(${getUnitsOf(type.value)})]`;
      }
      if (type.isNumberLiteral()) {
        return `[kind |-> "literal", value |-> ${isTlcInteger(type.value) ? `IntV(${type.value})` : `Num(StringToNumber(${getUnitsOf(String(type.value))}))`}]`;
      }
      if (type.flags & ts.TypeFlags.BigIntLiteral) {
        return `[kind |-> "literal", value |-> StringToBigInt(${getUnitsOf(checker.typeToString(type).slice(0, -1))})]`;
      }
      if (type.flags & ts.TypeFlags.BooleanLiteral) {
        return `[kind |-> "literal", value |-> Bool(${checker.typeToString(type) === "true" ? "TRUE" : "FALSE"})]`;
      }
      const kind = TYPE_KINDS.find((entry) => type.flags & entry.flag);
      if (kind !== undefined) return getKindTerm(kind.kinds);
      if (!isObjectType(type)) return ANY_TERM;
      if (type.getCallSignatures().length > 0) return getKindTerm(["function"]);
      const elements = isTypeReference(type) ? checker.getTypeArguments(type) : [];
      if (checker.isArrayType(type)) {
        return getTypeTermReference(`[kind |-> "array", element |-> ${getInner(elements[0])}]`);
      }
      if (isTypeReference(type) && isTupleTarget(type.target)) {
        const flags = type.target.elementFlags;
        if (flags.every((flag) => flag === ts.ElementFlags.Required)) {
          return getTypeTermReference(
            `[kind |-> "tuple", types |-> <<${elements.map(getInner).join(", ")}>>]`,
          );
        }
        const element = flags.includes(ts.ElementFlags.Variadic)
          ? ANY_TERM
          : getTerms("union", elements);
        return getTypeTermReference(`[kind |-> "array", element |-> ${element}]`);
      }
      const properties = type
        .getProperties()
        .filter((property) => !property.name.startsWith("__@") && !property.name.startsWith("#"));
      const symbol = type.getSymbol();
      const isMapped = isMappedType(type);
      const typeDeclarations =
        isMapped && properties.length > 0
          ? properties.flatMap((property) => property.declarations ?? [])
          : (symbol?.declarations ?? []);
      const isDeclared =
        (typeDeclarations.length > 0 || !isMapped) &&
        typeDeclarations.every((declaration) => declaration.getSourceFile().isDeclarationFile);
      const getObjectTerm = (
        getPropertyTerm: (property: ts.Symbol) => string,
        primitives: readonly string[],
      ) => {
        if (isDeclared) return getKindTerm(["object", "function", ...primitives]);
        return node === undefined &&
          symbol !== undefined &&
          isTooDeep(symbol, symbol.declarations?.[0])
          ? ANY_TERM
          : getTypeTermReference(
              `[kind |-> "object", keys |-> <<${properties.map((property) => `Str(${getUnitsOf(property.name)})`).join(", ")}>>, types |-> <<${properties.map(getPropertyTerm).join(", ")}>>, primitives |-> ${getKindSet(primitives)}]`,
            );
      };
      const mapped = isMapped ? getMappedParameter(type) : undefined;
      if (mapped !== undefined) {
        types.add(mapped.parameter);
        const chosen = rules.getChosen(mapped.parameter);
        const bound = chosen ?? getConstraint(mapped.parameter);
        if (bound === undefined) return ANY_TERM;
        const isOpen = chosen === undefined;
        const resolved = checker.getApparentType(type);
        if (resolved !== type) return isOpen && mapped.isStripped ? ANY_TERM : getInner(resolved);
        if (
          mapped.isWhole &&
          getUnionMembers(bound).every(
            (member) => isPrimitive(member) && !(member.flags & ts.TypeFlags.NonPrimitive),
          )
        ) {
          return getInner(bound);
        }
        if (!(bound.isIntersection() ? bound.types : [bound]).every(isObjectType)) return ANY_TERM;
        const boundProperties = checker.getPropertiesOfType(bound);
        const array = checker.resolveName("Array", undefined, ts.SymbolFlags.Type, false);
        const others = [
          ...primitiveTypes.map((primitive) => primitive.type),
          ...(array === undefined ? [] : [checker.getDeclaredTypeOfSymbol(array)]),
        ];
        if (isOpen && others.some((other) => hasRequiredProperties(other, boundProperties))) {
          return ANY_TERM;
        }
        return getObjectTerm((property) => {
          const boundProperty = checker.getPropertyOfType(bound, property.name);
          const isKept = boundProperty !== undefined && !isOptionalProperty(boundProperty);
          if (isOpen && !isOptionalProperty(property) && !isKept) return ANY_TERM;
          const propertyType = checker.getTypeOfSymbol(property);
          const term = getInner(propertyType);
          if (term !== ANY_TERM) return term;
          const base = checker.getBaseConstraintOfType(propertyType) ?? propertyType;
          return mapped.isStripped &&
            !isOptionalProperty(property) &&
            boundProperty !== undefined &&
            !isKept &&
            base.isUnion()
            ? getTerms(
                "union",
                base.types.filter((member) => !(member.flags & ts.TypeFlags.Undefined)),
              )
            : getInner(base);
        }, getPrimitiveKinds());
      }
      if (isMapped && type.constraintType !== undefined && hasOpenKeys(type.constraintType)) {
        return ANY_TERM;
      }
      return getObjectTerm(
        (property) => getInner(checker.getTypeOfSymbol(property)),
        getPrimitiveKinds(),
      );
    };
    const text = getText();
    const typeTerm: TypeTerm = {
      text,
      types: [...types],
      isOuterType: [...types].map((query) => outer.includes(query)),
      origins: [...origins],
      originLevels: [...origins].map((query) => countLevels(outer, query)),
    };
    rules.known.set(type, [...(rules.known.get(type) ?? []), typeTerm]);
    walk.builtTypes.push(type);
    return typeTerm;
  };
  const getTypeTerm = (type: ts.Type, rules = openRules): TypeTerm => {
    for (let mostLevels = MOST_NESTED_LEVELS; ; mostLevels--) {
      const walk: TypeWalk = {
        rules,
        mostLevels,
        growingTypes: 0,
        builtTypes: [],
        cutTypes: new Set(),
        brands: new Set(),
      };
      const firstBody = typeTermBodies.length;
      const typeTerm = buildTypeTerm(type, [], walk, false);
      if (!isOverfull(walk)) {
        for (const brand of walk.brands) brands.add(brand);
        for (const name of walk.cutTypes) {
          cutLevels.set(name, Math.min(mostLevels, cutLevels.get(name) ?? mostLevels));
        }
        return typeTerm;
      }
      for (const builtType of walk.builtTypes) rules.known.get(builtType)?.pop();
      for (const body of typeTermBodies.splice(firstBody)) typeTermIndexes.delete(body);
    }
  };
  const getReturnTerm = (definition: Exported, rules: TypeTermRules) => {
    const returned = getReturnType(definition);
    const written = definition.node.type ?? ts.getJSDocReturnType(definition.node);
    if (written === undefined || returned === undefined || !program.hasNullChecks) {
      return [];
    }
    const checked = getTypeTerm(
      isAwaited(definition.node) ? (checker.getAwaitedType(returned) ?? returned) : returned,
      rules,
    );
    const inner = checked.text;
    const term =
      inner === ANY_TERM || !isAwaited(definition.node)
        ? inner
        : getTypeTermReference(`[kind |-> "awaited", type |-> ${inner}]`);
    const chosen = checked.types.flatMap((type) => {
      const choice = type.flags & ts.TypeFlags.TypeParameter ? rules.getChosen(type) : undefined;
      return choice === undefined
        ? []
        : [`${checker.typeToString(type)} = ${checker.typeToString(choice)}`];
    });
    if (term === ANY_TERM || (options.isTypeChecked === true && chosen.length === 0)) return [];
    const shown = `${getWrittenText(written)}${chosen.length === 0 ? "" : ` for ${chosen.join(" and ")}`}`;
    return [[definition.name, { term, written: shown }] as const];
  };
  const getWrittenText = (node: ts.TypeNode) => node.getText().replace(/\s+/g, " ");
  const getWrittenType = (type: ts.Type, node: ts.TypeNode, isOptional: boolean) => {
    const term = getTypeTerm(type).text;
    return term === ANY_TERM
      ? undefined
      : {
          term: isOptional
            ? getTypeTermReference(
                `[kind |-> "union", types |-> <<${term}, ${getKindTerm(["undefined"])}>>]`,
              )
            : term,
          written: getWrittenText(node),
        };
  };
  const getUnionMembers = (type: ts.Type) => (type.isUnion() ? type.types : [type]);
  const getSettledType = (type: ts.Type) => checker.getAwaitedType(type) ?? type;
  const isThenable = (type: ts.Type) => getSettledType(type) !== type;
  const isCheckedThenable = (type: ts.Type) =>
    isThenable(type) && getTypeTerm(getSettledType(type)).text !== ANY_TERM;
  const isPromiseType = (type: ts.Type): boolean =>
    type.getSymbol()?.name === "Promise" ||
    ((isTypeReference(type) ? type.target : type).getBaseTypes() ?? []).some(isPromiseType);
  const getUnionTerm = (types: readonly ts.Type[]) => {
    const terms = types.map((type) => getTypeTerm(type).text);
    if (terms.includes(ANY_TERM)) return ANY_TERM;
    return terms.length === 1
      ? terms[0]
      : getTypeTermReference(`[kind |-> "union", types |-> <<${terms.join(", ")}>>]`);
  };
  const typeChecks =
    options.isTypeChecked === true && program.hasNullChecks
      ? collectTypeChecks({
          sourceFiles: program.sourceFiles,
          getPath: (path) => system.realpath(system.resolvePath(path)),
          getWrittenType: (node, isOptional) =>
            getWrittenType(checker.getTypeFromTypeNode(node), node, isOptional),
          getElementType: (node) => {
            const type = checker.getTypeFromTypeNode(node);
            return checker.isArrayType(type) && isTypeReference(type)
              ? getWrittenType(checker.getTypeArguments(type)[0], node, false)
              : undefined;
          },
          getReturn: (node) => {
            const written = node.type ?? ts.getJSDocReturnType(node);
            const signature = checker.getSignatureFromDeclaration(node);
            if (written === undefined || signature === undefined) {
              return { returned: undefined, settled: undefined };
            }
            const type = checker.getReturnTypeOfSignature(signature);
            const members = getUnionMembers(type);
            const term = getUnionTerm(members.filter(isThenable).map(getSettledType));
            return {
              returned: isAwaited(node) ? undefined : getWrittenType(type, written, false),
              settled:
                term === ANY_TERM || !members.some(isThenable)
                  ? undefined
                  : {
                      term,
                      written: getWrittenText(written),
                      unpromised: getUnionTerm(members.filter((member) => !isThenable(member))),
                    },
            };
          },
          isUnsettled: (node) => {
            const written = node.type ?? ts.getJSDocReturnType(node);
            if (written === undefined) return false;
            return getUnionMembers(checker.getTypeFromTypeNode(written)).some(
              (member) =>
                (isCheckedThenable(member) && !isPromiseType(member)) ||
                getTypeTerm(getSettledType(member)).types.some(isCheckedThenable),
            );
          },
        })
      : undefined;
  const getBases = (type: ts.Type): ts.Type[] => {
    const target = isTypeReference(type) ? type.target : type;
    return isInterfaceType(target)
      ? checker.getBaseTypes(target).flatMap((base) => [base, ...getBases(base)])
      : [];
  };
  const constructorGroups = getConstructorGroups().map((group) => {
    const made = new Map<ts.Symbol | undefined, Factory[]>();
    for (const constructor of group) {
      for (const target of new Set([
        ...getOwnTargets(constructor.returned),
        ...getBases(constructor.returned).map(getTarget),
      ])) {
        const known = made.get(target);
        if (known === undefined) made.set(target, [constructor]);
        else known.push(constructor);
      }
    }
    return made;
  });
  const isTotal = (node: ts.Expression): boolean => {
    if (isParenthesizedExpression(node)) return isTotal(node.expression);
    if (isPrefixUnaryExpression(node)) {
      return node.operator === ts.SyntaxKind.ExclamationToken && isTotal(node.operand);
    }
    if (isBinaryExpression(node)) {
      return (
        TOTAL_OPERATORS.has(node.operatorToken.kind) && isTotal(node.left) && isTotal(node.right)
      );
    }
    if (isCallExpression(node)) {
      const callee = node.expression;
      if (
        !isPropertyAccessExpression(callee) ||
        callee.name.text !== "has" ||
        !isIdentifier(callee.expression)
      ) {
        return false;
      }
      const type = checker.getTypeAtLocation(callee.expression);
      return (
        (isSetType(checker, type) || isMapType(checker, type)) && node.arguments.every(isTotal)
      );
    }
    return (
      isIdentifier(node) ||
      isLiteralExpression(node) ||
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword ||
      node.kind === ts.SyntaxKind.NullKeyword
    );
  };
  const hasCall = (node: ts.Node): boolean =>
    isCallExpression(node) ||
    isNewExpression(node) ||
    isTaggedTemplateExpression(node) ||
    ts.isAwaitExpression(node) ||
    (ts.forEachChild(node, (child) => hasCall(child) || undefined) ?? false);
  const getGuard = (
    found: StepGuard,
    parameters: Parameter[],
    chosen: ReadonlyMap<Parameter, Guard>,
  ) => {
    const findUsed = (node: ts.Node): Parameter[] => [
      ...parameters.filter(
        (parameter) => isIdentifier(node) && parameter.symbol === getSymbol(node),
      ),
      ...node.getChildren().flatMap(findUsed),
    ];
    const parameter = parameters.find(
      (candidate) =>
        candidate.symbol !== undefined && candidate.symbol === getSymbol(found.parameter),
    );
    const used = findUsed(found.set);
    const parameterNames = parameters.map((candidate) => candidate.name);
    return parameter === undefined ||
      !used.every((candidate) => chosen.has(candidate)) ||
      !isSetType(checker, checker.getTypeAtLocation(found.set)) ||
      findWrittenState(found.set, new Set()) !== undefined ||
      !found.skippedExits.every(isTotal) ||
      !found.exits.every(
        (exit) =>
          isTotal(exit) || (!hasCall(exit) && findWrittenState(exit, new Set()) === undefined),
      )
      ? undefined
      : {
          parameter,
          guard: {
            isDependent:
              used.length > 0 || found.exits.some((exit) => hasIdentifier(exit, parameterNames)),
            sets: [found.set],
          },
        };
  };
  const readGuards = (definition: Exported, parameters: Parameter[]) => {
    const chosen = new Map<Parameter, Guard>();
    const parameterNames = parameters.map((parameter) => parameter.name);
    for (const step of readStepGuards(definition.body, parameterNames)) {
      const found = getGuard(step, parameters, chosen);
      if (found === undefined) break;
      chosen.set(found.parameter, found.guard);
    }
    return chosen;
  };
  const isExact = (type: ts.Type): boolean =>
    type.isUnion()
      ? type.types.every(isExact)
      : getLiteral(type) !== undefined || (type.flags & ts.TypeFlags.Any) !== 0;
  const readStateGuards = (definition: Exported, parameters: Parameter[]) =>
    new Map(
      [...readGuards(definition, parameters)].filter((entry) => {
        const type = entry[0].type;
        return isInfinite(findDomain(type, { node: entry[0].node.type })) || !isExact(type);
      }),
    );
  const getLiteralText = (node: ts.Expression) =>
    isStringLiteral(node) ||
    isNumericLiteral(node) ||
    (isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      isNumericLiteral(node.operand))
      ? getLiteral(checker.getTypeAtLocation(node))
      : undefined;
  const getGuardedValues = (set: ts.Expression) => {
    const symbol = isIdentifier(set) ? getSymbol(set) : undefined;
    const declaration = symbol?.valueDeclaration;
    if (
      symbol === undefined ||
      declaration === undefined ||
      !isVariableDeclaration(declaration) ||
      declaration.parent.parent.parent !== sourceFile ||
      (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0 ||
      declaration.initializer === undefined ||
      !isNewExpression(declaration.initializer)
    ) {
      return undefined;
    }
    const constructed = getSymbol(declaration.initializer.expression);
    const initial = declaration.initializer.arguments ?? [];
    const elements =
      initial.length === 0
        ? []
        : initial.length === 1 && isArrayLiteralExpression(initial[0])
          ? initial[0].elements
          : undefined;
    if (
      constructed?.name !== "Set" ||
      !(constructed.declarations ?? []).every((inner) => inner.getSourceFile().isDeclarationFile) ||
      elements === undefined
    ) {
      return undefined;
    }
    const getAdded = (reference: ts.Identifier) => {
      const access = reference.parent;
      if (!isPropertyAccessExpression(access) || access.expression !== reference) return undefined;
      if (access.name.text === "size") return [];
      const call = access.parent;
      if (!isCallExpression(call) || call.expression !== access) return undefined;
      if (access.name.text === "has" || access.name.text === "delete") return [];
      const scope = ts.findAncestor(call, isFunctionLike);
      return access.name.text === "add" &&
        call.arguments.length === 1 &&
        isExpressionStatement(call.parent) &&
        (scope === undefined || exported.some((definition) => definition.node === scope))
        ? [getLiteralText(call.arguments[0])]
        : undefined;
    };
    const values = elements.map(getLiteralText);
    const findUnrecognized = (node: ts.Node): ts.Node | undefined => {
      if (!isIdentifier(node) || node === declaration.name || getSymbol(node) !== symbol) {
        return ts.forEachChild(node, findUnrecognized);
      }
      const added = getAdded(node);
      if (added === undefined) return node;
      values.push(...added);
      return undefined;
    };
    if (findUnrecognized(sourceFile) !== undefined) return undefined;
    const literals = values.flatMap((value) => (value === undefined ? [] : [value]));
    return literals.length === values.length ? [...new Set(literals)] : undefined;
  };
  const picksParameter = (definition: Exported) =>
    readStepGuards(
      definition.body,
      getPassedParameters(definition.node).map((parameter) => parameter.name.getText()),
    ).length > 0 && readStateGuards(definition, getParameters(definition)).size > 0;
  const readsFunction = (node: ts.Node, scope: ts.Node): boolean =>
    node.kind === ts.SyntaxKind.ThisKeyword ||
    (isIdentifier(node) &&
      (getSymbol(node)?.declarations ?? []).some(
        (declaration) => ts.findAncestor(declaration, (parent) => parent === scope) !== undefined,
      )) ||
    (ts.forEachChild(node, (child) => readsFunction(child, scope) || undefined) ?? false);
  const exportedValues = helpers.filter(
    (declared) => isValueVariable(declared.declaration) && getExportNames(declared).length > 0,
  );
  const exportedVariables = new Set(
    exportedValues.flatMap((declared) => getSymbol(declared.identifier) ?? []),
  );
  const handedReferences = [
    ...exportedValues.flatMap((declared) =>
      isIdentifier(declared.identifier)
        ? [{ node: declared.identifier, text: declared.identifier.text }]
        : [],
    ),
    ...exported.flatMap((definition) => {
      const reference =
        definition.imported === undefined && definition.method === undefined
          ? findReturnedReference(definition.body)
          : undefined;
      return reference === undefined ||
        readsFunction(reference.node, definition.node) ||
        findWrittenState(reference.node, new Set()) !== undefined
        ? []
        : [reference];
    }),
  ];
  const getHandedKeys = (parameterType: ts.Type) => [
    ...new Set(
      handedReferences.flatMap((reference) => {
        const type = checker.getNonNullableType(checker.getTypeAtLocation(reference.node));
        return (type.isUnion() ? type.types : [type]).some(isObjectType) &&
          checker.isTypeAssignableTo(type, parameterType)
          ? [reference.text]
          : [];
      }),
    ),
  ];
  const getHandedObject = (object: ts.Expression) =>
    findHandedObject(
      object,
      exported.map((definition) => definition.body),
      exportedVariables,
      getSymbol,
    );
  const findLookups = createParameterLookups(getSymbol, getTopLevelDeclaration);
  const readCollection = (lookup: Lookup, canRead: () => boolean): HeldCollection | undefined => {
    const isObject = lookup.method === "equals";
    const declaredType = checker.getTypeAtLocation(lookup.collection);
    const type = isObject ? checker.getNonNullableType(declaredType) : declaredType;
    const isArray = checker.isArrayType(type) || checker.isTupleType(type);
    const isMap = isMapType(checker, type);
    const isWeak = isGlobalType(checker, getCollectionType(checker, type), ["WeakSet", "WeakMap"]);
    const isKeyed = isSetType(checker, type) || isMap || isWeak;
    const handed =
      isObject && (type.isUnion() ? type.types : [type]).some(isObjectType) && canRead()
        ? getHandedObject(lookup.collection)
        : "never";
    const isTested = {
      delete: isKeyed,
      equals: handed !== "never",
      get: isMap || isWeak,
      has: isKeyed,
      includes: isArray,
    }[lookup.method];
    return isTested
      ? {
          type,
          handed,
          kind: isObject ? "object" : isWeak ? "weak" : isArray ? "array" : isMap ? "map" : "set",
        }
      : undefined;
  };
  const readTests = (definition: Exported, isContracted = false) => {
    const found = findLookups(definition.node, definition.body);
    if (found.length === 0) return [];
    const parameters = getParameters(definition);
    const chosen = readStateGuards(definition, parameters);
    const seen = new Set<string>();
    const tried = new Set<string>();
    return found.flatMap((lookup) => {
      const test = lookup.test;
      const parameter = parameters.find(
        (candidate) => candidate.symbol !== undefined && candidate.symbol === lookup.parameter,
      );
      if (
        parameter === undefined ||
        (!isContracted && chosen.has(parameter)) ||
        isExact(parameter.type)
      ) {
        return [];
      }
      const held = readCollection(test, () => !readsFunction(test.collection, lookup.scope));
      if (held === undefined) return [];
      const key = `${parameter.name} ${test.collection.getText()}`;
      if ((lookup.helper === undefined ? seen : tried).has(key)) return [];
      seen.add(key);
      const element =
        held.kind === "object"
          ? held.type
          : held.kind === "array"
            ? checker.getIndexTypeOfType(held.type, ts.IndexKind.Number)
            : getTypeArguments(held.type).at(0);
      const read = { expression: test.collection, index: lookup.index, helper: lookup.helper };
      const collection: TestedCollection =
        held.kind === "weak"
          ? { ...read, kind: held.kind, keys: getHandedKeys(parameter.type) }
          : { ...read, kind: held.kind };
      const getUntried = () => {
        if (collection.kind === "weak" && collection.keys.length === 0) {
          return "it tries only the ones that are exported or that an export returns as they are";
        }
        if (held.handed === "perhaps")
          return "it tries only an object that an export returns as it is";
        if (
          definition.imported !== undefined ||
          definition.method !== undefined ||
          isStarted(definition)
        ) {
          return "it tries them only for a function that the file itself exports";
        }
        if (readsFunction(test.collection, lookup.scope)) return "only the function can read it";
        if (findWrittenState(test.collection, new Set()) !== undefined) {
          return "reading it changes the state";
        }
        return collection.kind !== "weak" &&
          (element === undefined || !checker.isTypeAssignableTo(element, parameter.type))
          ? `it can hold values that ${parameter.name} can't take`
          : undefined;
      };
      const untried = getUntried();
      if (untried === undefined) tried.add(key);
      return untried !== undefined && lookup.helper !== undefined
        ? []
        : [{ parameter: parameter.name, collection, untried }];
    });
  };
  const isTried = (definition: Exported) =>
    picksParameter(definition) || readTests(definition).some((test) => test.untried === undefined);
  const hasState = variables.length > 0 || exported.some(isTried);
  const isAction = (definition: Exported) => {
    if (components.has(definition) || hooks.has(definition)) return false;
    const returnType = getReturnType(definition);
    const written = findWrittenState(definition.body, new Set());
    if (
      written !== undefined &&
      definition.method === undefined &&
      getPassedParameters(definition.node).length === 0 &&
      returnType !== undefined &&
      (returnType.flags & ts.TypeFlags.BooleanLike) !== 0 &&
      getTag(definition) === undefined
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't tell whether ${getShownName(definition)} is an action or an invariant: it returns a boolean, as an invariant does, and writes ${written.text}, as an action does. Return nothing from an action, and write no state in an invariant`,
        written,
      );
    }
    return (
      written !== undefined ||
      returnType === undefined ||
      (returnType.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0 ||
      isTried(definition)
    );
  };
  const isStepExport = (definition: Exported) =>
    isStarted(definition) || (hasState && isAction(definition));
  const getUnlistedKind = (type: ts.Type, node?: ts.TypeNode): string | undefined => {
    if (type.flags & ts.TypeFlags.Any) return node === undefined ? UNTYPED_KIND : ANY_KIND;
    if (type.flags & ts.TypeFlags.Unknown) return "unknown";
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      return getTypeArguments(type).some((element) => element.flags & ts.TypeFlags.Any)
        ? `an array of ${ANY_KIND}`
        : undefined;
    }
    if (type.isUnion()) {
      const kinds = type.types.map((member) => getUnlistedKind(member));
      const kind = UNLISTED_KINDS.find((candidate) => kinds.includes(candidate));
      return kind === undefined ? undefined : `a union with ${kind}`;
    }
    if (getCallback(type) !== undefined || isGlobalType(checker, type, ["Iterable"]))
      return undefined;
    if (type.getCallSignatures().length > 0) return "a function";
    const declaration = type.getSymbol()?.valueDeclaration;
    if (declaration !== undefined && isClassLike(declaration)) return "an instance of a class";
    return hasMethods(type) ? "an object with methods" : undefined;
  };
  // The kind of a union's value that TLC compares only with values of its kind.
  const getValueKind = (type: ts.Type) =>
    type.flags & ts.TypeFlags.NumberLike
      ? "number"
      : type.flags & ts.TypeFlags.BigIntLike
        ? "bigint"
        : type.flags & ts.TypeFlags.StringLike
          ? "string"
          : type.flags & ts.TypeFlags.BooleanLike
            ? "boolean"
            : checker.isArrayType(type) || checker.isTupleType(type)
              ? "array"
              : isSetType(checker, type)
                ? "Set"
                : isMapType(checker, type)
                  ? "Map"
                  : "object";
  const getMixedKinds = (type: ts.Type) => {
    const kinds = new Set<string>(
      (type.isUnion() ? type.types : [type])
        .filter((member) => getLiteral(member) !== "Null" && getLiteral(member) !== "Undefined")
        .map(getValueKind),
    );
    return VALUE_KINDS.filter((kind) => kinds.has(kind));
  };
  const getListCount = (facts: ExportFacts) =>
    facts.parameters.reduce((product, parameter, index) => {
      const domain = facts.domains[index];
      return facts.guarded.has(parameter) || isUnlisted(domain) ? product : product * domain.size;
    }, 1);
  const findUnlisted = (facts: ExportFacts) => {
    const index = facts.parameters.findIndex(
      (parameter, position) =>
        !facts.guarded.has(parameter) &&
        isInfinite(getListedText(parameter.type, facts.domains[position])),
    );
    return index === -1 ? undefined : { parameter: facts.parameters[index], index };
  };
  const getUnlistedReason = (unlisted: Parameter, domain: Domain | Infinite) => {
    const type = unlisted.type;
    const kind = getUnlistedKind(type, unlisted.node.type);
    const listedText = getListedText(type, domain);
    const kinds = getMixedKinds(type);
    if (kind !== undefined) {
      return `its parameter ${unlisted.name} is ${kind}, whose values tla-ts can't list`;
    }
    return isInfinite(listedText) && listedText.isIncomparable === true && kinds.length > 1
      ? `its parameter ${unlisted.name} is a union of ${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)}, whose values TLC can't compare`
      : `its parameter ${unlisted.name} takes values it can't list: ${isInfinite(listedText) ? getMessage(listedText) : ""}`;
  };
  const isLeftOut = (facts: ExportFacts, index: number) => {
    const parameter = facts.parameters[index];
    const kind = getUnlistedKind(parameter.type, parameter.node.type);
    return (
      parameter.node.dotDotDotToken === undefined &&
      checker.isOptionalParameter(parameter.node) &&
      !facts.guarded.has(parameter) &&
      kind !== UNTYPED_KIND &&
      kind !== ANY_KIND &&
      isInfinite(getListedText(parameter.type, facts.domains[index]))
    );
  };
  const getDeclaredThis = (definition: Exported) => {
    const declared = getThisParameter(definition.node);
    return definition.method !== undefined || declared === undefined
      ? undefined
      : getType(declared);
  };
  const isUndefinedThis = (type: ts.Type) =>
    (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
  const getUncalledReason = (definition: Exported, facts: ExportFacts) => {
    if (getTag(definition) !== undefined) return undefined;
    const node = definition.node;
    const declaredThis = getDeclaredThis(definition);
    if (
      declaredThis !== undefined &&
      !checker.isTypeAssignableTo(checker.getUndefinedType(), declaredThis)
    ) {
      return `it declares this as ${printType(declaredThis)}, and tla-ts passes no this`;
    }
    const omitted = node.parameters.find(
      (parameter) => parameter.questionToken !== undefined || parameter.initializer !== undefined,
    );
    if (
      omitted !== undefined &&
      (isFunctionDeclaration(node) || isFunctionExpression(node)) &&
      ((node.body !== undefined && getMayReadArguments(node.body)) ||
        node.parameters.some(getMayReadArguments))
    ) {
      return `it reads arguments, and tla-ts can't leave ${omitted.name.getText()} out of a call, which arguments tells from a call that passes undefined`;
    }
    const found = findUnlisted(facts);
    const count = getListCount(facts);
    if (found === undefined && count > setBound) {
      return `its parameters make ${count.toLocaleString("en-US")} argument lists, more than the ${setBound.toLocaleString("en-US")} it lists`;
    }
    if (found !== undefined) return getUnlistedReason(found.parameter, facts.domains[found.index]);
    return getPassedParameters(definition.node).length === 0 &&
      !isSyncStarted(definition) &&
      (isFunctionDeclaration(definition.node) ||
        isArrowFunction(definition.node) ||
        isFunctionExpression(definition.node)) &&
      isAlwaysThrowing(definition.node)
      ? "every call of it throws"
      : undefined;
  };
  const getReadProps = (definition: Exported, parameter: ts.ParameterDeclaration) => {
    const read = new Set<string>();
    const addPattern = (pattern: ts.ObjectBindingPattern) =>
      pattern.elements.every((element) => {
        const key = element.propertyName ?? element.name;
        if (element.dotDotDotToken !== undefined) return true;
        if (!isIdentifier(key) && !isStringLiteral(key) && !isNumericLiteral(key)) {
          return false;
        }
        read.add(key.text);
        return true;
      });
    if (isObjectBindingPattern(parameter.name)) {
      return addPattern(parameter.name) ? read : undefined;
    }
    if (!isIdentifier(parameter.name)) return undefined;
    const symbol = getSymbol(parameter.name);
    let isNamed = true;
    const visit = (node: ts.Node) => {
      if (isIdentifier(node) && getSymbol(node) === symbol) {
        const parent = node.parent;
        if (isPropertyAccessExpression(parent) && parent.expression === node) {
          read.add(parent.name.text);
        } else if (isElementAccessExpression(parent) && parent.expression === node) {
          if (isStringLiteralLike(parent.argumentExpression)) {
            read.add(parent.argumentExpression.text);
          } else isNamed = false;
        } else if (
          isVariableDeclaration(parent) &&
          parent.initializer === node &&
          isObjectBindingPattern(parent.name)
        ) {
          isNamed &&= addPattern(parent.name);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(definition.body);
    return isNamed ? read : undefined;
  };
  const isOptionalProp = (property: ts.Symbol) => (property.flags & ts.SymbolFlags.Optional) !== 0;
  const isUnlistedProp = (property: ts.Symbol) =>
    isUnlisted(findRungDomain(checker.getTypeOfSymbol(property)));
  const getUnlistedPropReason = (property: ts.Symbol) =>
    `its prop ${property.name} is ${printType(checker.getTypeOfSymbol(property))}, whose values tla-ts can't list`;
  const planProps = (definition: Exported): PropsPlan => {
    rung = RUNGS[0];
    keptProps.delete(definition);
    const props = getParameters(definition).at(0);
    if (props === undefined) return LISTED_PROPS;
    const properties = props.type.getProperties();
    isSampling = false;
    const unlisted = properties.filter(isUnlistedProp);
    isSampling = true;
    if (unlisted.length === 0) return LISTED_PROPS;
    const read = getReadProps(definition, props.node);
    const named = properties.filter(
      (property) => !isOptionalProp(property) || (read?.has(property.name) ?? true),
    );
    const stopped = named.find((property) => !isOptionalProp(property) && isUnlistedProp(property));
    if (stopped !== undefined) return { kind: "stopped", reason: getUnlistedPropReason(stopped) };
    const leftOut = named.filter(isUnlistedProp);
    const kept = named.filter((property) => !leftOut.includes(property));
    keptProps.set(definition, new Set(kept.map((property) => property.name)));
    return {
      kind: "narrowed",
      sampled: kept.filter((property) => unlisted.includes(property)),
      leftOut,
      unread: properties.length - named.length,
    };
  };
  const getPropsNotes = (shownName: string, plan: NarrowedProps) => [
    ...plan.sampled.map((property) => {
      const type = checker.getTypeOfSymbol(property);
      const domain = findRungDomain(type, {
        isHeldOptional: isOptionalProp(property),
        isMethod: true,
      });
      return `tla-ts renders ${shownName} with its prop ${property.name} only from ${isUnlisted(domain) ? "" : writeBoundNames(domain.text)}, a sample of the values of ${printType(type)}`;
    }),
    ...plan.leftOut.map(
      (property) =>
        `tla-ts renders ${shownName} without its prop ${property.name}: ${getUnlistedPropReason(property)}`,
    ),
    ...(plan.unread === 0
      ? []
      : [
          `tla-ts renders ${shownName} without the ${plan.unread} optional props it doesn't read by name`,
        ]),
  ];
  const notes: string[] = [];
  if (options.isTypeChecked === true && !program.hasNullChecks) {
    notes.push(
      "tla-ts checks no type of this program, whose TypeScript project turns strictNullChecks off",
    );
  }
  if (typeChecks !== undefined && typeChecks.unsettled.length > 0) {
    notes.push(
      `tla-ts checks no value that a promise settles to where a function returns the promise inside another value, or returns a thenable that may not be a Promise: ${typeChecks.unsettled.join(", ")}`,
    );
  }
  for (const brand of brands) {
    notes.push(`tla-ts checks only the primitive part of the type ${brand}, which no value holds`);
  }
  const getFacts = (definition: Exported, isStep: boolean, mask: number) => {
    const parameters = PREVIOUS_STATE_TAGS.has(getTag(definition) ?? "")
      ? []
      : getParameters(definition);
    eagerRung = getLowestRung(mask);
    flagged.unsure = 0;
    for (let index = 0; index < RUNGS.length; index++) {
      if ((mask & (1 << index)) === 0) continue;
      assumed[index].clear();
      deferredFields[index] = [];
    }
    const nameStarts = [boundNames.length];
    const mixedRungs: number[] = [];
    const domains = parameters.map((parameter) => {
      flagged.mixed = 0;
      const found =
        parameter.node.dotDotDotToken === undefined
          ? findSizedDomain(parameter.type, mask, {
              node: parameter.node.type,
              props: parameter.props,
            })
          : findListedDomain(parameter.type, mask, { node: parameter.node.type });
      nameStarts.push(boundNames.length);
      mixedRungs.push(flagged.mixed);
      return found;
    });
    const guarded: ReadonlyMap<Parameter, Guard> = isStep
      ? readGuards(definition, parameters)
      : new Map();
    const getRungFacts = (index: number): ExportFacts => ({
      rung: RUNGS[index],
      parameters,
      domains: domains.map((domain) => domain[index]),
      nameStarts,
      assumed: [
        ...new Set(getAssumed(index).map((note) => writeBoundNames(resolveFields(note)))),
      ].toSorted((left, right) => Number(right.includes(" := ")) - Number(left.includes(" := "))),
      hasMixed: mixedRungs.some((group) => (group & (1 << index)) !== 0),
      isMixed: isMixing,
      isPartial: assumed[index].has(PARTIAL_NOTE),
      guarded,
    });
    return { parameters, domains, mixedRungs, guarded, getRungFacts };
  };
  const hasSampleNote = (taken: readonly string[]) =>
    taken.some((entry) => !entry.startsWith("arrays up to length"));
  const isInstantiated = (taken: readonly string[]) =>
    taken.some(
      (entry) => !entry.startsWith("arrays up to length") && !entry.startsWith("numbers in "),
    );
  const isWithinLimit = (facts: ExportFacts) =>
    getListCount(facts) <= INSTANTIATED_LISTS ||
    (!(isMixing && facts.hasMixed) && !isInstantiated(facts.assumed));
  const walkRungs = (definition: Exported, isStep: boolean): RungWalk => {
    rung = RUNGS[0];
    const walked = getFacts(definition, isStep, ALL_RUNGS);
    return {
      getFacts: walked.getRungFacts,
      unsure: flagged.unsure,
      isMixable:
        walked.mixedRungs.some((group) => group !== 0) &&
        walked.parameters.every(
          (parameter, position) =>
            walked.mixedRungs[position] !== 0 ||
            walked.guarded.has(parameter) ||
            checker.isOptionalParameter(parameter.node) ||
            walked.domains[position].some((domain) => !isUnlisted(domain)),
        ),
      fields: deferredFields.slice(),
    };
  };
  const sampleFacts = (definition: Exported, isStep: boolean, walk: RungWalk): SampledFacts => {
    let facts = walk.getFacts(0);
    let isRewalked = false;
    const fitting = RUNGS.find((candidate, index) => {
      if (index > 0) {
        rung = candidate;
        isRewalked ||= (walk.unsure & (1 << index)) !== 0;
        if (isRewalked) {
          facts = getFacts(definition, isStep, 1 << index).getRungFacts(index);
        } else {
          replayFields(walk.fields[index]);
          facts = walk.getFacts(index);
        }
      }
      return isWithinLimit(facts);
    });
    return { facts, isFitting: fitting !== undefined };
  };
  const chooseEvery = (
    definition: Exported,
    sampled: SampledFacts,
    isShortenable: boolean,
  ): ChosenValues => {
    const facts = sampled.facts;
    let listed = facts.parameters.length;
    while (isShortenable && listed > 0 && isLeftOut(facts, listed - 1)) listed--;
    return {
      plan: LISTED_PROPS,
      facts: {
        ...facts,
        parameters: facts.parameters.slice(0, listed),
        domains: facts.domains.slice(0, listed),
      },
      isFitting: sampled.isFitting,
      omissions: facts.parameters
        .slice(listed)
        .map(
          (parameter, position) =>
            `tla-ts calls ${getShownName(definition)} without ${parameter.name}: ${getUnlistedReason(parameter, facts.domains[listed + position])}`,
        ),
    };
  };
  const isCalled = (chosen: ChosenValues) =>
    chosen.plan.kind !== "stopped" &&
    chosen.isFitting &&
    findUnlisted(chosen.facts) === undefined &&
    getListCount(chosen.facts) <= setBound;
  const saveOutput = () => {
    const nextIndices = names.getNextIndices();
    const fields = new Set(constructors.keys());
    const terms = new Map(openRules.known);
    const termCount = typeTermBodies.length;
    const listedCount = listedIds.size;
    const levels = new Map(cutLevels);
    return () => {
      names.setNextIndices(nextIndices);
      for (const field of constructors.keys()) if (!fields.has(field)) constructors.delete(field);
      for (const keyed of keyedFields.values()) {
        for (const [base, added] of keyed) {
          keyed.set(
            base,
            added.filter((field) => fields.has(field)),
          );
        }
      }
      for (const type of openRules.known.keys()) {
        const known = terms.get(type);
        if (known === undefined) openRules.known.delete(type);
        else openRules.known.set(type, known);
      }
      for (const body of typeTermBodies.splice(termCount)) typeTermIndexes.delete(body);
      for (const [type, listedId] of listedIds) {
        if (listedId >= listedCount) listedIds.delete(type);
      }
      cutLevels.clear();
      for (const [name, level] of levels) cutLevels.set(name, level);
      for (const [type, trees] of domainRows) {
        domainRows.set(
          type,
          trees.filter((tree) => !tree.isMixing),
        );
      }
    };
  };
  const chooseMixed = (choose: () => ChosenValues) => {
    const restoreOutput = saveOutput();
    isMixing = true;
    const chosen = choose();
    isMixing = false;
    if (isCalled(chosen)) return chosen;
    restoreOutput();
    return undefined;
  };
  const chooseValues = (
    definition: Exported,
    isStep: boolean,
    isShortenable: boolean,
  ): ChosenValues => {
    const walk = walkRungs(definition, isStep);
    const plain = sampleFacts(definition, isStep, walk);
    const every = chooseEvery(definition, plain, isShortenable);
    if (isCalled(every)) return every;
    const mixed = walk.isMixable
      ? chooseMixed(() => {
          const sampled = sampleFacts(definition, isStep, walkRungs(definition, isStep));
          return chooseEvery(definition, sampled, isShortenable);
        })
      : undefined;
    return mixed ?? every;
  };
  const chooseProps = (definition: Exported, isStep: boolean): ChosenValues => {
    flagged.mixed = 0;
    const plan = planProps(definition);
    const isMixedPlan = flagged.mixed !== 0;
    const walk = walkRungs(definition, isStep);
    const every = {
      ...chooseEvery(definition, sampleFacts(definition, isStep, walk), false),
      plan,
    };
    if (isCalled(every) || !(isMixedPlan || walk.isMixable)) return every;
    const mixed = chooseMixed(() => {
      const mixedPlan = planProps(definition);
      const sampled = sampleFacts(definition, isStep, walkRungs(definition, isStep));
      return { ...chooseEvery(definition, sampled, false), plan: mixedPlan };
    });
    return mixed ?? every;
  };
  const factsByExport = new Map<Exported, ExportFacts>();
  const steps: Exported[] = [];
  const callSites = new Map<string, CallSite[]>();
  const partlyCalled = new Set<Exported>();
  const isPartlyChecked = (definition: Exported) =>
    definition.method !== undefined &&
    options.limitedInstances?.has(definition.method.group) === true;
  const isExiting = !isProcessDeclared(sourceFile);
  const exits = exported.filter((definition) => {
    const body = definition.body;
    return (
      isExiting &&
      getPassedParameters(definition.node).length === 0 &&
      (isBlock(body)
        ? body.statements.length === 1 && isProcessExit(body.statements[0])
        : isProcessExit(body))
    );
  });
  const readComponent =
    react?.isReactJsx === true ? createComponentReader(checker, sourceFile) : undefined;
  const components = new Set(
    exported.filter((definition) => {
      const returned = getReturnType(definition);
      return (
        readComponent !== undefined &&
        definition.method === undefined &&
        returned !== undefined &&
        getPassedParameters(definition.node).every(
          (parameter) => parameter.dotDotDotToken === undefined,
        ) &&
        readComponent(
          getParameters(definition).map((parameter) => parameter.type),
          returned,
          definition.body,
        )
      );
    }),
  );
  const focusUse =
    components.size === 0 ? undefined : getFocusUse(program.sourceFiles.filter(isOwnFile));
  const importsReact = (file: ts.SourceFile) =>
    file.statements.some(
      (statement) =>
        isImportDeclaration(statement) &&
        isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === "react",
    );
  const getShownName = (definition: Exported) => {
    const binding = bindings.get(definition.name) ?? definition.name;
    return (
      definition.imported?.path ??
      methods.get(binding)?.path ??
      exportNames.get(definition.name) ??
      (binding === "*default*" ? "default" : binding)
    );
  };
  const hooks = new Set(
    exported.filter(
      (definition) =>
        importsReact(definition.declaration.getSourceFile()) &&
        !components.has(definition) &&
        /^use[A-Z0-9]/.test(definition.imported?.name ?? getShownName(definition)),
    ),
  );
  rung = RUNGS[0];
  const instanceParameters = new Map(
    instances.flatMap((instance) =>
      instance.parameters.map((parameter) => [parameter.binding, { instance, parameter }] as const),
    ),
  );
  const getUnchosenReason = (domain: string | Infinite, taken: readonly string[]) => {
    if (isInfinite(domain)) return getMessage(domain);
    return /\{\[(?:callback|guard|constant|promised) \|-> /.test(domain) ||
      [...domain.matchAll(/\[constructed \|-> \[(\S+) \|->/g)].some(
        (match) =>
          options.isModule === true || constructors.get(match[1])?.path[0] !== "globalThis",
      )
      ? `only the loaded module can build ${taken.join("; ")}`
      : undefined;
  };
  const getConstructedLists = (instance: ClassInstance): ConstructedLists => {
    const parameters = variables.flatMap((variable) => {
      const constructed = instanceParameters.get(variable.declared.name);
      const declaration = variable.declared.declaration;
      if (constructed?.instance !== instance || !isVariableDeclaration(declaration)) return [];
      const type = getType(declaration);
      assumed[RUNGS.indexOf(rung)].clear();
      const sized = findRungDomain(type, { node: declaration.type });
      const found = getListedText(type, sized);
      const domain = isInfinite(found) ? found : writeBoundNames(found);
      const taken = getAssumed(RUNGS.indexOf(rung)).map(writeBoundNames);
      const unchosen = getUnchosenReason(domain, taken);
      return [
        {
          binding: variable.declared.name,
          parameter: constructed.parameter,
          domain,
          taken,
          unchosen,
          size: unchosen !== undefined || isUnlisted(sized) ? 1 : sized.size,
        },
      ];
    });
    const taken = [
      ...new Set(
        parameters.flatMap((constructed) =>
          constructed.unchosen === undefined ? constructed.taken : [],
        ),
      ),
    ];
    return {
      parameters,
      taken,
      count: parameters.reduce((product, constructed) => product * constructed.size, 1),
      most: isMixing || isInstantiated(taken) ? INSTANTIATED_LISTS : setBound,
    };
  };
  const findSizedLists = (instance: ClassInstance) => {
    let lists = getConstructedLists(instance);
    for (const candidate of RUNGS.slice(1)) {
      if (lists.most !== INSTANTIATED_LISTS || lists.count <= lists.most) break;
      rung = candidate;
      lists = getConstructedLists(instance);
    }
    rung = RUNGS[0];
    return lists;
  };
  const findUnchosen = (lists: ConstructedLists) =>
    lists.parameters.find(
      (constructed) => constructed.parameter.isRequired && constructed.unchosen !== undefined,
    );
  const constructedLists = new Map(
    instances.map((instance) => {
      flagged.mixed = 0;
      const lists = findSizedLists(instance);
      isMixing = flagged.mixed !== 0 && findUnchosen(lists) !== undefined;
      const mixedLists = isMixing ? findSizedLists(instance) : lists;
      isMixing = false;
      const isBuilt = findUnchosen(mixedLists) === undefined && mixedLists.count <= mixedLists.most;
      return [instance, isBuilt ? mixedLists : lists] as const;
    }),
  );
  const constructedDomains = new Map(
    [...constructedLists.values()].flatMap((lists) =>
      lists.parameters.map((constructed) => [constructed.binding, constructed] as const),
    ),
  );
  const unbuilt = new Map(
    instances.flatMap((instance) => {
      const reason = unbuiltInstances.get(instance.name);
      return reason === undefined ? [] : [[instance, reason] as const];
    }),
  );
  for (const [instance, lists] of constructedLists) {
    if (unbuilt.has(instance)) continue;
    const required = findUnchosen(lists);
    if (required !== undefined) {
      unbuilt.set(
        instance,
        `tla-ts can't choose every value of the parameter ${required.parameter.name} of new ${instance.name}: ${required.unchosen}`,
      );
    } else if (lists.count > lists.most) {
      const samples = hasSampleNote(lists.taken) ? ` with ${lists.taken.join("; ")}` : "";
      unbuilt.set(
        instance,
        `the parameters of new ${instance.name} make ${lists.count.toLocaleString("en-US")} argument lists${samples}, more than the ${lists.most.toLocaleString("en-US")} it ${isInstantiated(lists.taken) ? "calls with values in place of a type" : "lists"}`,
      );
    }
  }
  if (hasUnresolvedType && options.isLoadingTypes !== true) {
    return { kind: "unresolved" as const };
  }
  if (unbuilt.size > unbuiltInstances.size) {
    return {
      kind: "unbuilt" as const,
      unbuilt: new Map([...unbuilt].map((entry) => [entry[0].name, entry[1]])),
    };
  }
  for (const [instance, lists] of constructedLists) {
    if (unbuilt.has(instance)) continue;
    if (hasSampleNote(lists.taken))
      notes.push(`tla-ts calls new ${instance.name} with ${lists.taken.join("; ")}`);
    for (const constructed of lists.parameters) {
      if (constructed.unchosen !== undefined) {
        notes.push(
          `tla-ts calls new ${instance.name} without ${constructed.parameter.name}: ${constructed.unchosen}`,
        );
      }
    }
  }
  const untypedCalls = new Map<Exported, UntypedCall>();
  const attempted = exported.filter((definition, exportIndex) => {
    boundIndexes.length = 0;
    if (exits.includes(definition)) return false;
    const isStep = isStepExport(definition);
    const isComponent = components.has(definition);
    const isHook = hooks.has(definition);
    const isShortenable =
      !isComponent &&
      !isHook &&
      getTag(definition) === undefined &&
      definition.signature?.isArityDispatched !== true;
    const chosen = isComponent
      ? chooseProps(definition, isStep)
      : chooseValues(definition, isStep, isShortenable);
    const propsPlan = chosen.plan;
    const facts = chosen.facts;
    rung = facts.rung;
    factsByExport.set(definition, facts);
    const shownName = getShownName(definition);
    const kept = facts.parameters.length;
    const taken = facts.assumed;
    const count = getListCount(facts);
    const reason =
      options.heldExports?.get(exportIndex) ??
      (definition.method?.instance === undefined
        ? undefined
        : unbuilt.get(definition.method.instance)) ??
      (propsPlan.kind === "stopped" ? propsPlan.reason : undefined) ??
      getUncalledReason(definition, facts) ??
      (!chosen.isFitting
        ? `its parameters make ${count.toLocaleString("en-US")} argument lists with ${taken.join("; ")}, more than the ${INSTANTIATED_LISTS.toLocaleString("en-US")} it calls with values in place of a type`
        : undefined) ??
      ((isComponent || isHook) && react?.isMountable !== true
        ? `it's a React ${isComponent ? "component" : "hook, which only a component's render calls"}, and tla-ts renders one only in an ES module that resolves react, react-dom, react-dom/client and react-dom/server`
        : undefined);
    const signatureNote = definition.signature?.note ?? "";
    const signatureText = signatureNote === "" ? "" : ` by ${signatureNote}`;
    const taking = hasSampleNote(taken)
      ? `${signatureText === "" ? "" : ","} ${facts.isPartial ? "only " : ""}with ${taken.join("; ")}`
      : "";
    const props = getParameters(definition).at(0);
    const untyped =
      reason === undefined || isStep || getTag(definition) !== undefined
        ? undefined
        : findUnlisted(facts)?.parameter;
    const untypedKind =
      untyped === undefined ? undefined : getUnlistedKind(untyped.type, untyped.node.type);
    if (untyped !== undefined && (untypedKind === UNTYPED_KIND || untypedKind === ANY_KIND)) {
      untypedCalls.set(definition, {
        node: definition.node,
        names: calleeNames.get(definition) ?? new Set(),
        noteIndex: notes.length,
        note: `tla-ts calls ${shownName}${signatureText} only on the program's own literal calls, as its parameter ${untyped.name} is ${untypedKind}`,
      });
    }
    if (reason !== undefined)
      notes.push(
        `tla-ts ${isComponent || isHook ? "renders" : "calls"} no ${shownName}${signatureText}: ${reason}`,
      );
    else if (isComponent)
      notes.push(
        `tla-ts renders ${shownName} as a React component with react-dom/server's renderToString, ${props === undefined ? "with no props" : `for each props value of ${printType(props.type)}`}${taking}, then mounts each that renders with react-dom/client and fires each click and submit a user can make on it and each change of a select to one of its options, of a number input to one of ${NUMBERS.map((value) => JSON.stringify(value)).join(", ")} and of another text field to one of ${TEXTS.map((value) => JSON.stringify(value)).join(", ")}${focusUse === undefined ? "" : ", moves the focus as those clicks and the Tab key do"}, except after a click on a link that leaves the page, which tla-ts doesn't follow`,
      );
    else if (isHook)
      notes.push(
        `tla-ts renders ${shownName} as a React hook, in a component that calls it${getPassedParameters(definition.node).length === 0 ? "" : " with each argument list"}, with react-dom/server's renderToString${signatureText}${taking}`,
      );
    else if (signatureText !== "" || taking !== "")
      notes.push(`tla-ts calls ${shownName}${signatureText}${taking}`);
    const declaredThis = getDeclaredThis(definition);
    if (
      reason === undefined &&
      declaredThis !== undefined &&
      !(declaredThis.isUnion() ? declaredThis.types : [declaredThis]).every(isUndefinedThis)
    ) {
      notes.push(
        `tla-ts calls ${shownName} only with this undefined, though it declares this as ${printType(declaredThis)}`,
      );
    }
    if (reason === undefined && facts.isPartial) partlyCalled.add(definition);
    if (reason === undefined && chosen.omissions.length > 0) {
      keptCounts.set(definition, kept);
      notes.push(...chosen.omissions);
    }
    if (reason === undefined && propsPlan.kind === "narrowed") {
      isMixing = facts.isMixed;
      notes.push(...getPropsNotes(shownName, propsPlan));
      isMixing = false;
    }
    if (reason === undefined && isStep && !isPartlyChecked(definition)) steps.push(definition);
    return reason === undefined || untypedCalls.has(definition);
  });
  if (hasUnresolvedType && options.isLoadingTypes !== true) {
    return { kind: "unresolved" as const };
  }
  const untyped = [...untypedCalls];
  const untypedSites = findCallSites({
    checked: program,
    source,
    path: program.sourceFile.fileName,
    targets: untyped.map((entry) => entry[1]),
    names: new Set(exported.flatMap(getCalleeNames)),
    library: options.library,
    system,
  });
  for (let index = 0; index < untyped.length; index++) {
    const [definition, call] = untyped[index];
    const sites = untypedSites[index];
    if (sites.length === 0) continue;
    callSites.set(definition.name, sites);
    notes[call.noteIndex] = `${call.note}: ${sites.map((site) => site.origin).join(", ")}`;
  }
  const callable = attempted.filter(
    (definition) => !untypedCalls.has(definition) || callSites.has(definition.name),
  );
  const called = callable.filter((definition) => !isPartlyChecked(definition));
  if (!hasState && called.some((definition) => components.has(definition))) {
    steps.push(
      ...called.filter(
        (definition) =>
          !steps.includes(definition) && !callSites.has(definition.name) && isAction(definition),
      ),
    );
  }
  const canChange = hasState && (variables.length > 0 || steps.length > 0);
  const growths = new Map<ts.Node, string>(
    classMembers.flatMap((found) => {
      const node = found.member.node;
      const growth =
        ts.isMethodDeclaration(node) && !found.isInherited ? getEndlessGrowth(node) : undefined;
      return growth === undefined ? [] : [[node, growth] as const];
    }),
  );
  for (const [name, limited] of options.limitedInstances ?? []) {
    const classMethods = callable.filter((definition) => definition.method?.group === name);
    const growing = classMethods.filter(
      (definition) => definition.method?.instance === undefined || growths.has(definition.node),
    );
    const others = classMethods.filter((definition) => !growing.includes(definition));
    const count = limited.states.toLocaleString("en-US");
    const everyNew = `${others.map(getShownName).join(", ")} on every new instance but not in every later state`;
    notes.push(
      `tla-ts stopped ${limited.growth === undefined ? `a check with ${name} at ${count} states, and there may be more` : `the check of ${name} at ${count} states: ${limited.growth}, so its states never end`}. It called ${[...(others.length === 0 ? [] : [everyNew]), ...(growing.length === 0 ? [] : [`${growing.map(getShownName).join(", ")} in only some states`])].join(", and ")}, so it may have missed a fault`,
    );
  }
  if (options.limitedInstances !== undefined) {
    const limitedNames = [...options.limitedInstances.keys()];
    const builtNames = limitedNames.filter((name) =>
      instances.some((instance) => instance.name === name),
    );
    const constraints = [
      ...(builtNames.length === 0
        ? []
        : [`TLA.constraint((instance: ${builtNames.join(" | ")}) => …)`]),
      ...(builtNames.length === limitedNames.length ? [] : ["TLA.constraint(() => …)"]),
    ];
    notes.push(
      `To choose the states that tla-ts checks instead, write ${constraints.join(" and ")} that returns true in them and false in the others`,
    );
  }
  for (const [type, trees] of domainRows) {
    let kept = 0;
    for (const tree of trees) {
      if (tree.mask === 1 << tree.eagerRung) trees[kept++] = tree;
    }
    trees.length = kept;
    if (kept === 0) domainRows.delete(type);
  }
  for (const unplain of unplainExported) {
    const isAsync = (unplain.node.modifiers ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
    );
    notes.push(
      `tla-ts calls no ${unplain.name}: it is ${isAsync ? "an async generator" : "a generator"}`,
    );
  }
  for (const definition of called) {
    const findThis = (node: ts.Node): ts.Node | undefined => {
      if (node.kind === ts.SyntaxKind.ThisKeyword) return node;
      const outer = getOuterParts(node);
      return outer === undefined
        ? ts.forEachChild(node, findThis)
        : outer.map(findThis).find((found) => found !== undefined);
    };
    const found =
      definition.label === undefined || isArrowFunction(definition.node)
        ? undefined
        : ts.forEachChild(definition.body, findThis);
    if (found !== undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't call ${definition.label} as Node's callers do: its this is the object that each reads it from, or undefined`,
        found,
      );
    }
  }
  rung = RUNGS[0];
  const init: string[] = [];
  const next: string[] = [];
  const fairness: string[] = [];
  const predicates: string[] = [];
  const sections = new Map<string, string[]>(
    [
      "INVARIANTS",
      "PROPERTIES",
      "CONSTRAINTS",
      "ACTION_CONSTRAINTS",
      "VIEW",
      "POSTCONDITIONS",
      "ASSUME",
    ].map((section) => [section, []]),
  );
  const list = (section: string, name: string) => sections.get(section)?.push(name);
  for (const variable of variables) {
    const declaration = variable.declared.declaration;
    const constructed = constructedDomains.get(variable.declared.name);
    const instance = instanceParameters.get(variable.declared.name)?.instance;
    if (constructed !== undefined && instance !== undefined) {
      if (!unbuilt.has(instance) && constructed.unchosen === undefined) {
        init.push(`${variable.name} \\in ${constructed.domain}`);
      }
    } else if (isVariableDeclaration(declaration) && declaration.initializer === undefined) {
      const found = findStartDomain(declaration);
      const domain = found.domain;
      const taken = found.taken;
      if (isInfinite(domain)) {
        notes.push(
          `tla-ts starts ${variable.declared.name} at undefined, as Node does: ${getMessage(domain)}`,
        );
      } else if (hasSampleNote(taken)) {
        notes.push(
          `tla-ts starts ${variable.declared.name} at undefined, as Node does: only a call's arguments take ${taken.join("; ")}`,
        );
      } else {
        init.push(`${variable.name} \\in ${domain}`);
      }
    }
  }
  const quantify = (quantifier: string, bounds: string[], body: string) =>
    bounds.length === 0 ? body : `${quantifier} ${bounds.join(", ")} : ${body}`;
  const declareParameters = (definition: Exported) =>
    getParameters(definition).map((parameter, index) => ({
      ...parameter,
      index,
      tla: names.getFresh(parameter.name),
    }));
  const unlistedNotes: string[] = [];
  const translateStep = (
    definition: Exported,
    facts: ExportFacts,
    name = definition.name,
    tested: ReadonlyMap<string, TestedCollection[]> = new Map(),
    dropped?: number,
  ) => {
    const parameters = declareParameters(definition).filter(
      (parameter) => parameter.index !== dropped,
    );
    const chosen = readStateGuards(definition, parameters);
    for (const parameter of parameters) {
      const collections = tested.get(parameter.name);
      if (collections !== undefined) {
        chosen.set(parameter, {
          isDependent: false,
          sets: collections.map((collection) => collection.expression),
        });
      }
    }
    const head =
      parameters.length === 0
        ? name
        : `${name}(${parameters.map((parameter) => parameter.tla).join(", ")})`;
    const kind = definition.tags.has("strongFair")
      ? "SF_vars"
      : definition.tags.has("fair")
        ? "WF_vars"
        : undefined;
    if (parameters.length === 0) {
      next.push(head);
      if (kind !== undefined) fairness.push(`${kind}(${head})`);
      return;
    }
    const domains = parameters.map((parameter) =>
      chosen.has(parameter) ? GUARDED : getDomain(facts, parameter, parameter.index),
    );
    const independent = parameters.flatMap((parameter, index) =>
      chosen.get(parameter)?.isDependent === true
        ? []
        : [`${parameter.tla} \\in ${domains[index]}`],
    );
    const dependent = [...chosen]
      .filter((entry) => entry[1].isDependent)
      .reduceRight(
        (inner, entry) =>
          `\\E ${parameters.find((parameter) => parameter === entry[0])?.tla} \\in ${GUARDED} : ${inner}`,
        head,
      );
    const step = quantify("\\E", independent, dependent);
    next.push(step);
    if (kind === undefined) return;
    const bounds = parameters.map((parameter, index) => {
      const guard = chosen.get(parameter);
      if (guard === undefined) return domains[index];
      const values = guard.sets.map(getGuardedValues);
      return values.includes(undefined) ? undefined : `{${[...new Set(values.flat())].join(", ")}}`;
    });
    const unlisted = parameters.filter((_parameter, index) => bounds[index] === undefined);
    for (const parameter of unlisted) {
      unlistedNotes.push(
        `tla-ts makes ${getShownName(definition)} fair for some value of ${parameter.name}, not for each one: it can't list every value that ${chosen
          .get(parameter)
          ?.sets.map((set) => set.getText())
          .join(" or ")} holds`,
      );
    }
    if (unlisted.length > 0) {
      fairness.push(
        quantify(
          "\\A",
          parameters.flatMap((parameter, index) =>
            chosen.has(parameter) ? [] : [`${parameter.tla} \\in ${domains[index]}`],
          ),
          `${kind}(${quantify(
            "\\E",
            parameters.flatMap((parameter) =>
              chosen.get(parameter)?.isDependent === false
                ? [`${parameter.tla} \\in ${GUARDED}`]
                : [],
            ),
            dependent,
          )})`,
        ),
      );
      return;
    }
    const conditions = parameters.flatMap((parameter) =>
      chosen.has(parameter) ? [`${parameter.tla} \\in ${GUARDED}`] : [],
    );
    fairness.push(
      quantify(
        "\\A",
        parameters.map((parameter, index) => `${parameter.tla} \\in ${bounds[index]}`),
        `${kind}(${[...conditions, head].join(" /\\ ")})`,
      ),
    );
  };
  const getHeldText = (collection: TestedCollection) =>
    collection.kind === "object"
      ? `the object in ${collection.expression.getText()}`
      : `the values that ${collection.expression.getText()} holds`;
  const testedSteps = new Map<string, TestedStep>();
  const addTestedSteps = (
    checked: Exported,
    action: Exported,
    tests: ReturnType<typeof readTests>,
    translate: (name: string, picked: ReadonlyMap<string, TestedCollection[]>) => void,
  ) => {
    const tested = new Map<string, TestedCollection[]>();
    for (const test of tests) {
      if (test.untried !== undefined) continue;
      tested.set(test.parameter, [...(tested.get(test.parameter) ?? []), test.collection]);
    }
    const entries = [...tested];
    for (let mask = 1; mask < 1 << entries.length; mask++) {
      const picked = new Map(entries.filter((_entry, index) => (mask & (1 << index)) !== 0));
      const name = names.getFresh(`${checked.name}InSet`);
      bindings.set(name, bindings.get(checked.name) ?? checked.name);
      const shown = exportNames.get(checked.name);
      if (shown !== undefined) exportNames.set(name, shown);
      testedSteps.set(name, { action: action.name, collections: picked });
      translate(name, picked);
    }
  };
  const sharedCalls = new Map<string, SharedCall>();
  const sharedCallTranslations: (() => void)[] = [];
  const unsharedArguments: string[] = [];
  const addSharedCalls = (
    checked: Exported,
    action: Exported,
    readFacts: () => ExportFacts,
    translate: (name: string, dropped: number, facts: ExportFacts) => void,
  ) => {
    const parameters = getParameters(action);
    const owner = action.method?.instance === undefined ? undefined : action.declaration.parent;
    const found = findSharedArguments({
      parameters,
      receiver:
        owner !== undefined && isClassLike(owner) ? checker.getTypeAtLocation(owner) : undefined,
      body: action.body,
      checker,
      getSymbol,
    });
    const unsharedNames = [
      ...found.receivers.map((index) => `this and ${parameters[index].name}`),
      ...found.overlapping.map(
        (pair) => `${parameters[pair.left].name} and ${parameters[pair.right].name}`,
      ),
    ];
    const claim =
      getTag(checked) === undefined
        ? monitored.find((contract) => contract.method === action.declaration)?.name
        : getShownName(checked);
    if (claim !== undefined && unsharedNames.length > 0) {
      unsharedArguments.push(`${claim} (${unsharedNames.join(", ")})`);
    }
    if (claim !== undefined && found.shared.length > 1) {
      notes.push(
        `tla-ts checks ${claim} with one object as two arguments, but not as three, and not with two such pairs`,
      );
    }
    if (found.shared.length === 0) return;
    const facts = readFacts();
    const unlisted = findUnlisted(facts)?.parameter;
    for (const shared of found.shared) {
      const guarded = steps.includes(action)
        ? [...readStateGuards(action, parameters)].find(
            (entry) =>
              entry[1].isDependent ||
              entry[0] === parameters[shared.kept] ||
              entry[0] === parameters[shared.dropped],
          )
        : undefined;
      const untried = isStarted(checked)
        ? "it doesn't try that for a function that waits in a service"
        : guarded !== undefined
          ? `the function chooses ${guarded[0].name} from the state`
          : (bindings.get(checked.name) ?? checked.name) === "*default*"
            ? "the export has no name in the file"
            : unlisted !== undefined
              ? `it can't choose every value of ${unlisted.name}`
              : undefined;
      if (untried !== undefined) {
        notes.push(
          `tla-ts doesn't call ${getShownName(action)} with one object as both ${parameters[shared.kept].name} and ${parameters[shared.dropped].name}: ${untried}`,
        );
        continue;
      }
      const name = names.getFresh(`${checked.name}WithSame`);
      exportNames.set(name, getShownName(checked));
      bindings.set(name, `$tlaTsShared${sharedCalls.size}`);
      sharedCalls.set(name, {
        ...shared,
        action: action.name,
        node: action.node,
        called: checked.name,
      });
      const sharedRung = rung;
      sharedCallTranslations.push(() => {
        boundIndexes.length = 0;
        rung = sharedRung;
        translate(name, shared.dropped, facts);
      });
    }
  };
  const listCheck = (
    name: string,
    action: Exported,
    facts: ExportFacts,
    picked?: ReadonlyMap<string, TestedCollection[]>,
    dropped?: number,
  ) => {
    const bounds = declareParameters(action).flatMap((parameter) =>
      parameter.index === dropped
        ? []
        : [
            `${parameter.tla} \\in ${picked?.has(parameter.name) === true ? GUARDED : getDomain(facts, parameter, parameter.index)}`,
          ],
    );
    predicates.push(`${name} == ${quantify("\\A", bounds, "TRUE")}`);
    list("INVARIANTS", name);
  };
  const addSharedLaw = (definition: Exported, facts: ExportFacts) => {
    const law = findAppliedFunction(definition.body);
    addSharedCalls(
      definition,
      law === undefined ? definition : { ...definition, body: law.body },
      () => facts,
      (name, dropped) => listCheck(name, definition, facts, undefined, dropped),
    );
  };
  const readContractedTypes = (definition: Exported) => {
    const values = getParameters(definition)[0].type;
    if (!isTypeReference(values) || !isTupleTarget(values.target)) return [];
    const flags = values.target.elementFlags;
    return checker
      .getTypeArguments(values)
      .map((type, index) =>
        flags[index] === ts.ElementFlags.Optional
          ? checker.getNullableType(type, ts.TypeFlags.Undefined)
          : type,
      );
  };
  const addSharedContract = (
    definition: Exported,
    subject: ts.Expression,
    contractFacts: ExportFacts,
  ) => {
    const signature = checker.getTypeAtLocation(subject).getCallSignatures().at(-1);
    const node = signature?.getDeclaration();
    if (signature === undefined || node === undefined) return;
    const body = "body" in node && node.body !== undefined ? node.body : undefined;
    const action = {
      ...definition,
      node,
      body: body ?? definition.body,
      signature: { value: signature, note: "", isArityDispatched: false },
    };
    contractedTypes.set(action, readContractedTypes(definition));
    const index = RUNGS.indexOf(contractFacts.rung);
    addSharedCalls(
      definition,
      action,
      () => {
        isMixing = contractFacts.isMixed;
        const facts = getFacts(action, false, 1 << index).getRungFacts(index);
        isMixing = false;
        return facts;
      },
      (name, dropped, facts) => listCheck(name, action, facts, undefined, dropped),
    );
  };
  const translateTestedContract = (definition: Exported, contractFacts: ExportFacts) => {
    if (!isCallExpression(definition.body)) return;
    const subject = definition.body.arguments[0];
    const contracted = isIdentifier(subject) ? getSymbol(subject) : undefined;
    const action =
      contracted === undefined
        ? undefined
        : called.find((candidate) => getSymbol(candidate.identifier) === contracted);
    const facts = action === undefined ? undefined : factsByExport.get(action);
    if (action === undefined || facts === undefined) {
      const node = getAnyFunction(contracted?.valueDeclaration);
      const tests =
        node?.body === undefined
          ? []
          : readTests({ ...definition, node, body: node.body, signature: undefined }, true);
      for (const test of tests) {
        notes.push(
          `tla-ts doesn't check the contract of ${contracted?.name} with ${getHeldText(test.collection)} as ${test.parameter}: it tries them only for a function that the file itself exports`,
        );
      }
      addSharedContract(definition, subject, contractFacts);
      return;
    }
    rung = facts.rung;
    addTestedSteps(definition, action, readTests(action, true), (name, picked) =>
      listCheck(name, action, facts, picked),
    );
    if (
      facts.parameters.some((parameter, index) =>
        isInfinite(getListedText(parameter.type, facts.domains[index])),
      )
    ) {
      rung = contractFacts.rung;
      addSharedContract(definition, subject, contractFacts);
      return;
    }
    addSharedCalls(
      definition,
      action,
      () => facts,
      (name, dropped) => listCheck(name, action, facts, undefined, dropped),
    );
  };
  const translateCall = (
    definition: Exported,
    facts: ExportFacts,
    name = definition.name,
    dropped?: number,
  ) => {
    const sites = callSites.get(definition.name);
    predicates.push(
      `${name} == ${quantify(
        "\\A",
        sites === undefined
          ? declareParameters(definition).flatMap((parameter) =>
              parameter.index === dropped
                ? []
                : [`${parameter.tla} \\in ${getDomain(facts, parameter, parameter.index)}`],
            )
          : [`${names.getFresh("call")} \\in 1..${sites.length}`],
        "LET result == TRUE IN result = result",
      )}`,
    );
    list(
      !components.has(definition) &&
        !hooks.has(definition) &&
        (definition.method?.instance !== undefined ||
          readsState(definition.declaration, new Set([definition.declaration])) ||
          (canChange &&
            ((definition.method !== undefined && hasThis(definition.body)) ||
              readsHolder(
                definition.declaration,
                new Set([definition.declaration]),
                hasStaticMember ? holdsState : isImportedHolder,
              ))))
        ? "INVARIANTS"
        : "ASSUME",
      name,
    );
  };
  const previousStates = called.flatMap((definition) =>
    PREVIOUS_STATE_TAGS.has(getTag(definition) ?? "") &&
    getPassedParameters(definition.node).length === 1
      ? [{ definition, parameter: getPassedParameters(definition.node)[0] }]
      : [],
  );
  const getImportNames = (file: ts.SourceFile) =>
    file.statements.flatMap((statement) => {
      const clause = isImportDeclaration(statement) ? statement.importClause : undefined;
      const named = clause?.namedBindings;
      return [
        ...(clause?.name === undefined ? [] : [clause.name]),
        ...(named !== undefined && isNamedImports(named)
          ? named.elements.map((element) => element.name)
          : []),
      ].flatMap((name) => {
        const symbol = getSymbol(name);
        return symbol !== undefined &&
          (symbol.flags & ts.SymbolFlags.Alias) !== 0 &&
          isValueVariable(checker.getAliasedSymbol(symbol).valueDeclaration)
          ? [name.text]
          : [];
      });
    });
  const unchangedNames = new Set(
    previousStates.length === 0
      ? []
      : [
          ...helpers
            .filter((declared) => isValueVariable(declared.declaration))
            .map((declared) => declared.name),
          ...getImportNames(sourceFile),
        ],
  );
  const getPreviousNames = (
    previous: { definition: Exported; parameter: ts.ParameterDeclaration },
    held: ReadonlySet<string>,
  ) => {
    const type = getType(previous.parameter);
    const read =
      type.flags & ts.TypeFlags.Any
        ? [...(getReadProps(previous.definition, previous.parameter) ?? held)]
        : type.getProperties().map((property) => property.name);
    return read.filter((name) => held.has(name));
  };
  const isOwnStep = (definition: Exported) => definition.node.getSourceFile() === sourceFile;
  const prevConstBindings = new Set(
    previousStates
      .filter((previous) => isOwnStep(previous.definition))
      .flatMap((previous) => getPreviousNames(previous, unchangedNames)),
  );
  const importedStepNames = new Map(
    previousStates
      .filter((previous) => !isOwnStep(previous.definition))
      .map((previous) => {
        const file = previous.definition.node.getSourceFile();
        const held = new Set([
          ...file.statements
            .flatMap(getDeclared)
            .filter((declared) => isValueVariable(declared.declaration))
            .map((declared) => declared.name),
          ...getImportNames(file),
        ]);
        return [previous.definition.name, getPreviousNames(previous, held)] as const;
      }),
  );
  const monitored = sourceFile.statements.flatMap((statement) => {
    const call =
      ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression)
        ? statement.expression.right
        : undefined;
    return call !== undefined &&
      isCallExpression(call) &&
      call.expression.getText() === MONITOR_NAME &&
      ts.isStringLiteral(call.arguments[0])
      ? [{ name: call.arguments[0].text, method: getSymbol(call.arguments[1])?.valueDeclaration }]
      : [];
  });
  for (const statement of sourceFile.statements) {
    const call = ts.isExpressionStatement(statement) ? statement.expression : undefined;
    if (
      call !== undefined &&
      isCallExpression(call) &&
      call.expression.getText() === NOTE_NAME &&
      ts.isStringLiteral(call.arguments[0])
    ) {
      notes.push(call.arguments[0].text);
    }
  }
  if (monitored.length > 0) {
    notes.push(
      `tla-ts checks these contracts of methods on every call that the model makes: ${monitored.map((contract) => contract.name).join(", ")}`,
    );
  }
  const importedDefinitions = exported.filter(
    (definition) => definition.node.getSourceFile() !== sourceFile,
  );
  const importedFiles = new Set(
    importedDefinitions.map((definition) => definition.node.getSourceFile()),
  );
  for (const file of [sourceFile, ...importedFiles]) rejectContractAssignments(file);
  const assuming = listMet([
    sourceFile.text,
    ...importedDefinitions.map((definition) => definition.node.getText()),
    ...[...importedFiles].flatMap((file) =>
      file.statements
        .map((statement) => statement.getText())
        .filter((statement) => statement.includes(`${MONITOR_NAME}(`)),
    ),
  ]);
  const refinements: ModelRefinement[] = [];
  const targets = new Map<string, string>();
  const translateProperty = (definition: Exported, tag: string, facts: ExportFacts) => {
    if (tag === "target") return;
    const node = definition.node;
    const hasPreviousState = PREVIOUS_STATE_TAGS.has(tag);
    const isQuantified = TEMPORAL_TAGS.has(tag) || INVARIANT_TAGS.has(tag) || tag === "leadsTo";
    if (!hasPreviousState && !isQuantified && node.parameters.length > 0) {
      throw new TlaTypeScriptError(
        `The function that TLA.${tag} takes can't have parameters`,
        node.parameters[0],
      );
    }
    if (tag === "always" && node.parameters.length === 0) {
      throw new TlaTypeScriptError(
        "Give TLA.always a function that takes the state before the step, or use TLA.invariant",
        node,
      );
    }
    if (
      hasPreviousState &&
      (node.parameters.length > 1 ||
        (node.parameters.length === 1 && !isIdentifier(node.parameters[0].name)))
    ) {
      throw new TlaTypeScriptError(
        "Take the state before the step as one parameter",
        node.parameters[0],
      );
    }
    const bounds = isQuantified
      ? declareParameters(definition).map(
          (parameter, index) => `${parameter.tla} \\in ${getDomain(facts, parameter, index)}`,
        )
      : [];
    const define = (body: string) => predicates.push(`${definition.name} == ${body}`);
    if (INVARIANT_TAGS.has(tag)) {
      define(quantify("\\A", bounds, "TRUE"));
      list("INVARIANTS", definition.name);
    }
    if (tag === "init" || tag === "assume") {
      define("TRUE");
      list("INVARIANTS", definition.name);
    }
    const operator = TEMPORAL_TAGS.get(tag);
    if (operator !== undefined) {
      define(quantify("\\A", bounds, operator("TRUE")));
      list("PROPERTIES", definition.name);
    }
    if (tag === "leadsTo") {
      const name = (definition.tags.get("leadsTo") ?? "").split(/\s/)[0];
      const target = exported.find(
        (candidate) =>
          candidate.node.getSourceFile() === node.getSourceFile() &&
          candidate.identifier.getText() === name,
      );
      if (target === undefined) {
        throw new TlaTypeScriptError(`TLA.leadsTo names an unknown function: ${name}`, node);
      }
      targets.set(definition.name, target.name);
      define(quantify("\\A", bounds, "TRUE ~> TRUE"));
      list("PROPERTIES", definition.name);
    }
    if (tag === "always") {
      define("[][TRUE]_vars");
      list("PROPERTIES", definition.name);
    }
    if (tag === "view") {
      if ((sections.get("VIEW")?.length ?? 0) > 0) {
        throw new TlaTypeScriptError("A model can have only one TLA.view", node);
      }
      define("TRUE");
      list("VIEW", definition.name);
    }
    if (tag === "refines") {
      const comment = (definition.tags.get("refines") ?? "").trim();
      const parts = comment === "" ? [] : comment.split(/\s+/);
      const target = parts[0];
      if (target === undefined || target === "") {
        throw new TlaTypeScriptError(
          "TLA.refines must name an abstract .tla or .tla.ts file",
          node,
        );
      }
      refinements.push({ name: definition.name, target, spec: parts[1] });
      define("[][TRUE]_vars");
      list("PROPERTIES", definition.name);
    }
    const section = PREDICATE_TAGS.get(tag);
    if (section !== undefined) {
      define("TRUE");
      list(section, definition.name);
    }
  };
  const unsettled = new Set<string>();
  const lookedUp: { definition: Exported; tests: ReturnType<typeof readTests> }[] = [];
  for (const definition of called) {
    const facts = factsByExport.get(definition);
    if (facts === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts has no values for the parameters of ${getShownName(definition)}`,
        definition.node,
      );
    }
    boundIndexes.length = 0;
    rung = facts.rung;
    const tag = getTag(definition);
    if (tag !== undefined) {
      const rule =
        (isIdentifier(definition.body)
          ? getAnyFunction(getSymbol(definition.body)?.valueDeclaration)
          : undefined) ?? definition.body;
      rejectAssignment(rule);
      const changedState = tag === "invariant" ? findWrittenState(rule, new Set()) : undefined;
      if (changedState !== undefined) {
        notes.push(
          `${getShownName(definition)} calls code that changes ${changedState.text}: what it reads after that call can differ from the program's state, and tla-ts drops the change`,
        );
      }
      translateProperty(definition, tag, facts);
      if (tag === "contract") translateTestedContract(definition, facts);
      if (tag === "law") addSharedLaw(definition, facts);
      for (const pair of findUnsharedValues(definition.body, checker, getSymbol)) {
        notes.push(
          `tla-ts doesn't check ${getShownName(definition)} with one object as both ${pair[0]} and ${pair[1]}: each parameter gets its own objects from the values that TLA.forall lists`,
        );
      }
      continue;
    }
    const tests = readTests(definition);
    lookedUp.push({ definition, tests });
    for (const test of tests) {
      const held = `${getShownName(definition)} with ${getHeldText(test.collection)} as ${test.parameter}`;
      if (test.untried !== undefined) {
        notes.push(`tla-ts doesn't call ${held}: ${test.untried}`);
      } else if (test.collection.kind === "weak") {
        notes.push(
          `tla-ts calls ${held} only where they are exported or an export returns them as they are`,
        );
      }
    }
    if (steps.includes(definition)) {
      translateStep(definition, facts);
      addTestedSteps(definition, definition, tests, (name, picked) =>
        translateStep(definition, facts, name, picked),
      );
      addSharedCalls(
        definition,
        definition,
        () => facts,
        (name, dropped) => translateStep(definition, facts, name, undefined, dropped),
      );
      continue;
    }
    if (hooks.has(definition)) {
      translateCall(definition, facts);
      continue;
    }
    const returnType = getReturnType(definition);
    const isAsync = isAwaited(definition.node);
    const settledType =
      returnType !== undefined && isAsync ? checker.getAwaitedType(returnType) : returnType;
    if (
      definition.method === undefined &&
      !components.has(definition) &&
      getPassedParameters(definition.node).length === 0 &&
      settledType !== undefined &&
      (isAsync || (settledType.flags & ts.TypeFlags.BooleanLike) === 0) &&
      ((settledType.flags &
        (ts.TypeFlags.BooleanLike | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !==
        0 ||
        (settledType.isUnion() &&
          settledType.types.some((inner) => (inner.flags & ts.TypeFlags.BooleanLike) !== 0)))
    ) {
      unsettled.add(definition.name);
    }
    const declaration = definition.declaration;
    const isBuilt =
      isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      isCallExpression(skipCasts(declaration.initializer));
    if (
      definition.method !== undefined ||
      getPassedParameters(definition.node).length > 0 ||
      returnType === undefined ||
      (returnType.flags & ts.TypeFlags.BooleanLike) === 0 ||
      isBuilt
    ) {
      if (
        variables.length > 0 &&
        getPassedParameters(definition.node).length > 0 &&
        returnType !== undefined &&
        (returnType.flags & ts.TypeFlags.BooleanLike) !== 0
      ) {
        notes.push(
          `tla-ts checks ${getShownName(definition)} only for a throw: it returns a boolean but takes parameters, and only a function with none is an invariant`,
        );
      }
      translateCall(definition, facts);
      if (!components.has(definition) && !callSites.has(definition.name)) {
        addSharedCalls(
          definition,
          definition,
          () => facts,
          (name, dropped) => translateCall(definition, facts, name, dropped),
        );
      }
      continue;
    }
    predicates.push(`${definition.name} == TRUE`);
    list("INVARIANTS", definition.name);
  }
  if (unsharedArguments.length > 0) {
    notes.push(
      `tla-ts doesn't try one object as both of the values named here: ${nameSome(unsharedArguments)}`,
    );
  }
  for (const translate of sharedCallTranslations) translate();
  rung = RUNGS[0];
  const endless = findEndlessCount(sourceFile, checker, steps, called, (target) => {
    const symbol = isIdentifier(target) ? getSymbol(target) : undefined;
    const declaration = symbol?.valueDeclaration;
    const initializer =
      declaration !== undefined && isVariableDeclaration(declaration)
        ? declaration.initializer
        : undefined;
    const start =
      initializer !== undefined &&
      isPrefixUnaryExpression(initializer) &&
      initializer.operator === ts.SyntaxKind.MinusToken
        ? initializer.operand
        : initializer;
    return (
      symbol !== undefined &&
      stateSymbols.has(symbol) &&
      start !== undefined &&
      isNumericLiteral(start) &&
      Number.isSafeInteger(Number(start.text))
    );
  });
  const isChecking = [...sections.entries()].some(
    ([sectionName, innerNames]) => sectionName !== "VIEW" && innerNames.length > 0,
  );
  const endlessSymbol = endless === undefined ? undefined : getSymbol(endless);
  const counter =
    endless === undefined || endlessSymbol === undefined || stateSymbols.has(endlessSymbol)
      ? undefined
      : called.find(
          (definition) => definition.node.pos <= endless.pos && endless.end <= definition.node.end,
        );
  const endlessText =
    counter === undefined
      ? endless?.getText()
      : `${getShownName(counter)}'s captured ${endless?.getText()}`;
  if (endless !== undefined && !isChecking) {
    throw new TlaTypeScriptError(
      `tla-ts can't check a model whose states never end: an action counts ${endlessText} on at each step, and the model checks nothing that could stop it`,
      endless,
    );
  }
  if (
    called.some((definition) => {
      const tag = getTag(definition);
      return (
        tag !== undefined && (TEMPORAL_TAGS.has(tag) || tag === "leadsTo" || tag === "refines")
      );
    })
  ) {
    notes.push(...unlistedNotes);
  }
  const isGuarded = next.some((step) => step.includes(GUARDED));
  const stateNames = variables.map((variable) => variable.name);
  const returning = called.filter(
    (definition) => !components.has(definition) && !hooks.has(definition),
  );
  const returned = returning.flatMap((definition) =>
    getReturnTerm(definition, callSites.has(definition.name) ? openRules : chosenRules),
  );
  const openNames = new Set(
    returning.flatMap((definition) =>
      getReturnTerm(definition, openRules).map((entry) => entry[0]),
    ),
  );
  const comparedNames = new Set(sections.get("ASSUME"));
  const uncompared = called.filter((definition) => {
    const type = getReturnType(definition);
    if (
      type === undefined ||
      !openNames.has(definition.name) ||
      getTag(definition) !== undefined ||
      predicates.includes(`${definition.name} == TRUE`)
    ) {
      return false;
    }
    return comparedNames.has(definition.name)
      ? !isAwaited(definition.node) &&
          getUnionMembers(type).some(
            (member) =>
              isPromiseType(member) &&
              getUnionMembers(getSettledType(member)).every(
                (settled) => (settled.flags & UNCHECKED_SETTLED_FLAGS) === 0,
              ),
          )
      : (getSettledType(type).flags & ts.TypeFlags.Void) === 0;
  });
  if (uncompared.length > 0) {
    notes.push(
      `tla-ts checks the declared return type of these functions only with -checkTypes: ${uncompared.map(getShownName).join(", ")}`,
    );
  }
  const findPassed = createPassedLookups(getSymbol, (symbol) =>
    (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol),
  );
  const readsLocal = (node: ts.Node): boolean =>
    (isIdentifier(node) &&
      (getSymbol(node)?.declarations ?? []).some(
        (declaration) => ts.findAncestor(declaration.parent, isFunctionLike) !== undefined,
      )) ||
    (ts.forEachChild(node, readsLocal) ?? false);
  const isGlobal = (node: ts.Expression) => {
    const rootDeclarations = getSymbol(getRoot(node))?.declarations ?? [];
    return (
      rootDeclarations.length > 0 &&
      rootDeclarations.every((declaration) => declaration.getSourceFile().isDeclarationFile)
    );
  };
  const missed = lookedUp.flatMap((entry) => {
    const parameters = getParameters(entry.definition);
    const chosen = readStateGuards(entry.definition, parameters);
    const collections = parameters.flatMap((parameter) =>
      chosen.has(parameter) || isExact(parameter.type)
        ? []
        : findPassed(parameter.node).flatMap((lookup) => {
            const text = lookup.collection.getText();
            return entry.tests.some(
              (test) =>
                test.parameter === parameter.name && test.collection.expression.getText() === text,
            ) ||
              readsLocal(lookup.collection) ||
              isGlobal(lookup.collection) ||
              readCollection(lookup, () => true) === undefined
              ? []
              : [text];
          }),
    );
    return collections.length === 0
      ? []
      : [{ name: getShownName(entry.definition), collections: [...new Set(collections)] }];
  });
  if (missed.length > 0) notes.push(getMissedNote(missed));
  for (const [name, levels] of cutLevels) {
    notes.push(
      `tla-ts checks values of the type ${name} only ${levels} levels deep: it accepts any value nested deeper`,
    );
  }
  const calledNodes = new Set<ts.Node>(callable.map((definition) => definition.node));
  const factories = called.flatMap((definition) => {
    const type = getReturnType(definition);
    if (type === undefined || components.has(definition) || hooks.has(definition)) return [];
    const returnedMethods = getReturnedMethods(
      checker,
      definition.body,
      isAwaited(definition.node) ? (checker.getAwaitedType(type) ?? type) : type,
      calledNodes,
    );
    const uncalled = [
      ...(returnsStatefulFunction(definition.node, definition.body, getSymbol, (node) => {
        const written = getWritten(node);
        return written === undefined ? [] : getWrittenRoots(written);
      })
        ? ["the function it returns"]
        : []),
      ...(returnedMethods.length === 0
        ? []
        : [`the methods of what it returns: ${returnedMethods.join(", ")}`]),
    ];
    return uncalled.length === 0 ? [] : [{ definition, uncalled }];
  });
  const factoryNodes = new Set<ts.Node>(factories.map((factory) => factory.definition.node));
  const usedNames = new Set<string>();
  const findUses = (node: ts.Node): void => {
    if (factoryNodes.has(node)) return;
    if (isCallExpression(node) && isIdentifier(node.expression)) {
      usedNames.add(node.expression.text);
    }
    ts.forEachChild(node, findUses);
  };
  if (factories.length > 0) findUses(sourceFile);
  const unusedFactories = factories.filter(
    (factory) =>
      ![...(calleeNames.get(factory.definition) ?? [])].some((name) => usedNames.has(name)),
  );
  for (const factory of unusedFactories) {
    notes.push(
      `tla-ts calls ${getShownName(factory.definition)}, but not ${factory.uncalled.join(" or ")}`,
    );
  }
  notes.push(
    ...getSkippedMemberNotes(
      checker,
      mapExports(sourceFile, [], [sourceFile], (binding, path) => {
        const module = checker.getSymbolAtLocation(binding.file);
        const symbol = module && checker.tryGetMemberInModuleExports(binding.name, module);
        return symbol === undefined ? [] : [{ name: path, symbol }];
      }),
      {
        sourceFile,
        functions: new Set<ts.Node>(
          [...boundExported, ...reexported, ...unplainExported].map(
            (definition) => definition.node,
          ),
        ),
        members: memberNodes,
      },
    ),
    ...called.flatMap((definition) => {
      if (!components.has(definition)) return [];
      const unfired = getUnfiredEvents(checker, definition.node, focusUse !== undefined);
      const shownName = getShownName(definition);
      const events = `it fires only click, submit, input, change of a select${focusUse === undefined ? "" : ", mousedown, mouseup, and focus and blur of an element"}`;
      return [
        ...(unfired.handlers.length === 0
          ? []
          : [
              `${SKIPPED_EXPORT}${EITHER_FORMAT.format(unfired.handlers)} handler that ${shownName} renders: it fires only clicks, submits${focusUse === undefined ? " and changes" : ", changes and moves of the focus"}`,
            ]),
        ...(unfired.listeners.length === 0
          ? []
          : [
              `${SKIPPED_EXPORT}${EITHER_FORMAT.format(unfired.listeners)} listener that ${shownName} adds: ${events}`,
            ]),
        ...(unfired.unnamedListeners.length === 0
          ? []
          : [
              `tla-ts may never call the listener that ${shownName} adds for the event ${EITHER_FORMAT.format(unfired.unnamedListeners)}: ${events}`,
            ]),
      ];
    }),
  );
  const calledTags = called.map(getTag);
  const uncheckedRules = calledTags.includes(undefined)
    ? []
    : called.filter((_definition, index) => {
        const tag = calledTags[index] ?? "";
        return tag === "invariant" || tag === "always" || TEMPORAL_TAGS.has(tag);
      });
  if (uncheckedRules.length > 0) {
    notes.push(
      `tla-ts checks ${uncheckedRules.map(getShownName).join(", ")} only as the program starts: the file exports no function that tla-ts can call`,
    );
  }
  const typeTermNames = typeTermBodies.map(() => names.getFresh("TypeTerm"));
  const getNamedTypeTerm = (text: string) =>
    replaceTypeTermReferences(text, (index) => typeTermNames[index]);
  const text = [
    "---- MODULE Frame ----",
    ...([...stateNames, ...(isGuarded ? [GUARDED] : [])].length === 0
      ? []
      : [`VARIABLES ${[...stateNames, ...(isGuarded ? [GUARDED] : [])].join(", ")}`]),
    ...typeTermBodies.map((body, index) => `${typeTermNames[index]} == ${getNamedTypeTerm(body)}`),
    `vars == <<${stateNames.join(", ")}>>`,
    `Init == ${junction("/\\", ["TRUE", ...init])}`,
    `Next == ${next.length === 0 ? "FALSE" : junction("\\/", next)}`,
    `Spec == ${junction("/\\", ["Init", "[][Next]_vars", ...fairness])}`,
    ...predicates,
    ...(sections.get("ASSUME") ?? []).map((name) => `ASSUME ${name}`),
    "====",
  ].join("\n");
  const config = [
    "SPECIFICATION Spec",
    ...[...sections].flatMap((entry) =>
      entry[0] === "ASSUME" || entry[1].length === 0
        ? []
        : [entry[0], ...entry[1].map((name) => `  ${name}`)],
    ),
    ...(exits.length > 0 || (variables.length === 0 && canChange) ? ["CHECK_DEADLOCK FALSE"] : []),
  ].join("\n");
  const calledPaths = new Map<string, CalledPath>();
  for (const [field, constructor] of constructors) {
    calledPaths.set(field, {
      path: constructor.path,
      module: constructor.module,
      isNew: constructor.isNew,
      runner: constructor.runner,
    });
  }
  const readOnly = new Set<ts.Node>(
    classMembers.flatMap((found) => (isReadOnly(found.member, checker) ? [found.member.body] : [])),
  );
  const classGrowths = new Map<string, string | undefined>(
    [...new Set(classMembers.map((found) => found.group))].flatMap((name) => {
      const classMethods = called.filter((definition) => definition.method?.group === name);
      const found = classMethods.find((definition) => growths.has(definition.node));
      return classMethods.every((definition) => readOnly.has(definition.body))
        ? []
        : [[name, found && `${getShownName(found)} ${growths.get(found.node)}`] as const];
    }),
  );
  return {
    kind: "framed" as const,
    isScript: called.length === 0,
    assuming,
    exportCounts: hasExports(sourceFile, commonJs)
      ? {
          called: called.filter((definition) => !partlyCalled.has(definition)).length,
          functions: exported.length + unplainExported.length,
          partlyCalled: called.filter((definition) => partlyCalled.has(definition)).length,
          calledOnLiterals: called.filter((definition) => callSites.has(definition.name)).length,
          partlyChecked: callable.length - called.length,
        }
      : undefined,
    text,
    source: parseModule(text),
    config,
    variables: stateNames.map((name): StateVariable => ({ name })),
    moduleVariables: shownFiles.map((file) => ({
      path: file.fileName,
      names: file.statements
        .flatMap(getDeclared)
        .filter((declared) => isLet(declared) || isInstance(declared))
        .map((declared) => declared.name),
    })),
    notes,
    bindings,
    imported,
    methods,
    exportNames,
    constructors: calledPaths,
    properties: new Set(
      exported.flatMap((definition) => (definition.label === undefined ? [] : [definition.name])),
    ),
    signatures: new Map(
      exported.flatMap((definition) =>
        definition.signature === undefined || definition.imported !== undefined
          ? []
          : [[getBindingName(definition.identifier), definition.node] as const],
      ),
    ),
    typeChecks:
      typeChecks === undefined
        ? undefined
        : {
            ...typeChecks,
            definitions: typeTermBodies.map(
              (body, index) => `${typeTermNames[index]} == ${getNamedTypeTerm(body)}`,
            ),
            functions: typeChecks.functions.map((checked) => ({
              ...checked,
              parameters: checked.parameters.map((parameter) => ({
                ...parameter,
                term: getNamedTypeTerm(parameter.term),
              })),
              returned:
                checked.returned === undefined
                  ? undefined
                  : { ...checked.returned, term: getNamedTypeTerm(checked.returned.term) },
              settled:
                checked.settled === undefined
                  ? undefined
                  : {
                      ...checked.settled,
                      term: getNamedTypeTerm(checked.settled.term),
                      unpromised: getNamedTypeTerm(checked.settled.unpromised),
                    },
            })),
            casts: typeChecks.casts.map((cast) => ({
              ...cast,
              term: getNamedTypeTerm(cast.term),
            })),
          },
    symmetric,
    refinements,
    prevConstBindings: [...prevConstBindings],
    importedStepNames,
    targets,
    shownInstances,
    unsettled,
    awaited: new Set(
      called.flatMap((definition) =>
        isAwaited(definition.node)
          ? [
              definition.name,
              ...[...testedSteps, ...sharedCalls].flatMap((entry) =>
                entry[1].action === definition.name ? [entry[0]] : [],
              ),
            ]
          : [],
      ),
    ),
    testedSteps,
    sharedCalls,
    returns: new Map(
      returned.map((entry) => [entry[0], { ...entry[1], term: getNamedTypeTerm(entry[1].term) }]),
    ),
    callSites,
    keptCounts: new Map([...keptCounts].map((entry) => [entry[0].name, entry[1]] as const)),
    endlessCount: endlessText,
    classGrowths,
    growingMethods: new Set(
      called.flatMap((definition) => (growths.has(definition.node) ? [definition.name] : [])),
    ),
    components: new Set(
      called.flatMap((definition) => (components.has(definition) ? [definition.name] : [])),
    ),
    readCoordinates:
      components.size === 0
        ? []
        : findMemberNames(program.sourceFiles.filter(isOwnFile), COORDINATES),
    focusUse,
    hooks: new Set(
      called.flatMap((definition) => (hooks.has(definition) ? [definition.name] : [])),
    ),
    exportIndexes: new Map(exported.map((definition, index) => [definition.name, index])),
    nodes: new Map(exported.map((definition) => [definition.name, definition.node])),
    started: steps.flatMap((definition) => (isStarted(definition) ? [definition.name] : [])),
    hasSyncStarts: steps.some(isSyncStarted),
  };
};

const SYMMETRIC_METHODS = new Set([
  "add",
  "clear",
  "delete",
  "difference",
  "get",
  "has",
  "includes",
  "intersection",
  "isDisjointFrom",
  "isSubsetOf",
  "isSupersetOf",
  "pop",
  "push",
  "set",
  "symmetricDifference",
  "union",
]);

const SYMMETRIC_OPERATORS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.CommaToken,
]);

const findAsymmetry = (
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  types: readonly SymmetricType[],
  shouldCheckTypes: boolean,
) => {
  const named = new Set(types.flatMap((type) => type.values));
  const isExiting = !isProcessDeclared(sourceFile);
  const isWide = (type: ts.Type) =>
    (type.isUnion() ? type.types : [type]).some(
      (inner) =>
        (inner.flags &
          (ts.TypeFlags.String |
            ts.TypeFlags.TemplateLiteral |
            ts.TypeFlags.StringMapping |
            ts.TypeFlags.Any |
            ts.TypeFlags.Unknown |
            ts.TypeFlags.TypeVariable |
            ts.TypeFlags.Index |
            ts.TypeFlags.Conditional |
            ts.TypeFlags.Substitution)) !==
          0 ||
        ((inner.flags & ts.TypeFlags.Object) !== 0 &&
          (inner.getSymbol()?.name === "Object" ||
            (checker.getPropertiesOfType(inner).length === 0 &&
              inner.getCallSignatures().length === 0))),
    );
  const isStringy = (node: ts.Expression) => {
    const type = checker.getTypeAtLocation(node);
    return (
      isWide(type) ||
      (type.isUnion() ? type.types : [type]).some(
        (inner) => (inner.flags & ts.TypeFlags.StringLiteral) !== 0,
      )
    );
  };
  const isIndexed = (node: ts.Expression) => {
    const type = checker.getTypeAtLocation(node);
    return (
      isStringy(node) ||
      checker.isArrayLikeType(type) ||
      checker.getIndexInfoOfType(type, ts.IndexKind.Number) !== undefined ||
      type.getCallSignatures().length > 0
    );
  };
  const isInert = (node: ts.Expression): boolean =>
    isNumericLiteral(node) ||
    (isStringLiteral(node) && !named.has(node.text)) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (isIdentifier(node) && node.text === "undefined") ||
    (isArrayLiteralExpression(node) && node.elements.length === 0) ||
    (isObjectLiteralExpression(node) && node.properties.length === 0) ||
    (isNewExpression(node) &&
      isIdentifier(node.expression) &&
      (node.expression.text === "Set" || node.expression.text === "Map") &&
      (node.arguments ?? []).length === 0);
  const isSymmetricLiteral = (node: ts.ObjectLiteralExpression) => {
    const keys = node.properties.map((property) =>
      isPropertyAssignment(property) &&
      (isIdentifier(property.name) || isStringLiteral(property.name)) &&
      isInert(property.initializer)
        ? property.name.text
        : undefined,
    );
    const texts = node.properties.map((property) =>
      isPropertyAssignment(property) ? property.initializer.getText() : undefined,
    );
    return types.some(
      (type) =>
        keys.length === type.values.length &&
        type.values.every((value) => keys.includes(value)) &&
        texts.every((text) => text !== undefined && text === texts[0]),
    );
  };
  const isNameOf = (node: ts.Identifier) =>
    isPropertyAccessExpression(node.parent) ||
    isPropertyAssignment(node.parent) ||
    isShorthandPropertyAssignment(node.parent) ||
    isBindingElement(node.parent) ||
    isMethodDeclaration(node.parent) ||
    isPropertyDeclaration(node.parent) ||
    isGetAccessorDeclaration(node.parent) ||
    isSetAccessorDeclaration(node.parent) ||
    isEnumMember(node.parent);
  const isModuleFunction = (node: ts.Expression) =>
    isIdentifier(node) &&
    (checker.getSymbolAtLocation(node)?.declarations ?? []).some(
      (declaration) =>
        declaration.getSourceFile() === sourceFile &&
        (isFunctionDeclaration(declaration) ||
          (isVariableDeclaration(declaration) &&
            (declaration.parent.flags & ts.NodeFlags.Const) !== 0 &&
            declaration.initializer !== undefined &&
            (isArrowFunction(declaration.initializer) ||
              isFunctionExpression(declaration.initializer)))),
    );
  const isSymmetricMethod = (node: ts.Expression) => {
    if (!isPropertyAccessExpression(node) || !SYMMETRIC_METHODS.has(node.name.text)) {
      return false;
    }
    const type = checker.getTypeAtLocation(node.expression);
    return (type.isUnion() ? type.types : [type]).every((inner) =>
      ["Set", "ReadonlySet", "Map", "ReadonlyMap", "Array", "ReadonlyArray"].includes(
        inner.getSymbol()?.name ?? "",
      ),
    );
  };
  if (shouldCheckTypes) {
    const localFuncNames = new Set<string>();
    const collectLocalFuncs = (node: ts.Node): void => {
      if (isFunctionDeclaration(node) && node.name !== undefined) {
        localFuncNames.add(node.name.text);
      } else if (
        isVariableDeclaration(node) &&
        isIdentifier(node.name) &&
        (node.parent.flags & ts.NodeFlags.Const) !== 0 &&
        node.initializer !== undefined &&
        (isArrowFunction(node.initializer) || isFunctionExpression(node.initializer))
      ) {
        localFuncNames.add(node.name.text);
      }
      ts.forEachChild(node, collectLocalFuncs);
    };
    collectLocalFuncs(sourceFile);
    const visitSyntactic = (node: ts.Node, isTopLevel: boolean): ts.Node | undefined => {
      if (
        isTypeNode(node) ||
        isTypeAliasDeclaration(node) ||
        isInterfaceDeclaration(node) ||
        (isObjectLiteralExpression(node) && isTopLevel && isSymmetricLiteral(node)) ||
        (isExiting && isProcessExit(node))
      ) {
        return undefined;
      }
      if (
        isForInStatement(node) ||
        isForOfStatement(node) ||
        isSpreadElement(node) ||
        isSpreadAssignment(node) ||
        isArrayBindingPattern(node) ||
        (isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          isArrayLiteralExpression(node.left)) ||
        (isYieldExpression(node) && node.asteriskToken !== undefined) ||
        isTemplateExpression(node) ||
        isTaggedTemplateExpression(node) ||
        (isNewExpression(node) &&
          !(
            isIdentifier(node.expression) &&
            (node.expression.text === "Set" || node.expression.text === "Map")
          )) ||
        (isCallExpression(node) &&
          (!isIdentifier(node.expression) || !localFuncNames.has(node.expression.text)) &&
          (!isPropertyAccessExpression(node.expression) ||
            !SYMMETRIC_METHODS.has(node.expression.name.text)))
      ) {
        return node;
      }
      return ts.forEachChild(node, (child) =>
        visitSyntactic(child, isTopLevel && !isFunctionLike(child) && !isClassLike(child)),
      );
    };
    const quick = ts.forEachChild(sourceFile, (statement) => visitSyntactic(statement, true));
    if (quick !== undefined) return quick;
  }
  const visit = (node: ts.Node, isTopLevel: boolean): ts.Node | undefined => {
    if (
      isTypeNode(node) ||
      isTypeAliasDeclaration(node) ||
      isInterfaceDeclaration(node) ||
      (isObjectLiteralExpression(node) && isTopLevel && isSymmetricLiteral(node)) ||
      (isExiting && isProcessExit(node))
    ) {
      return undefined;
    }
    const isAsymmetric =
      ((isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) && named.has(node.text)) ||
      (isIdentifier(node) && named.has(node.text) && isNameOf(node)) ||
      (shouldCheckTypes &&
        ((isExpression(node) && isWide(checker.getTypeAtLocation(node))) ||
          isForInStatement(node) ||
          isForOfStatement(node) ||
          isSpreadElement(node) ||
          isSpreadAssignment(node) ||
          isArrayBindingPattern(node) ||
          (isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            isArrayLiteralExpression(node.left)) ||
          (isYieldExpression(node) && node.asteriskToken !== undefined) ||
          isTemplateExpression(node) ||
          isTaggedTemplateExpression(node) ||
          (isBinaryExpression(node) &&
            !SYMMETRIC_OPERATORS.has(node.operatorToken.kind) &&
            (isStringy(node.left) || isStringy(node.right))) ||
          ((isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
            node.operator !== ts.SyntaxKind.ExclamationToken &&
            isStringy(node.operand)) ||
          (isPropertyAccessExpression(node) && isStringy(node.expression)) ||
          (isElementAccessExpression(node) &&
            isStringy(node.argumentExpression) &&
            isIndexed(node.expression)) ||
          (isCallExpression(node) &&
            !isModuleFunction(node.expression) &&
            !isSymmetricMethod(node.expression)) ||
          (isNewExpression(node) &&
            !(
              isIdentifier(node.expression) &&
              (node.expression.text === "Set" || node.expression.text === "Map")
            ))));
    return isAsymmetric
      ? node
      : ts.forEachChild(node, (child) =>
          visit(child, isTopLevel && !isFunctionLike(child) && !isClassLike(child)),
        );
  };
  return ts.forEachChild(sourceFile, (statement) => visit(statement, true));
};

const getUnnamedTypes = (
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  types: readonly SymmetricType[],
): readonly SymmetricType[] => {
  if (types.length === 0) return types;
  const found = findAsymmetry(sourceFile, checker, types, false);
  if (found === undefined) {
    return findAsymmetry(sourceFile, checker, types, true) === undefined ? types : [];
  }
  const named = isIdentifier(found) || isStringLiteralLike(found) ? found.text : undefined;
  return getUnnamedTypes(
    sourceFile,
    checker,
    types.filter((type) => !type.values.some((value) => value === named)),
  );
};

const getSymmetricTypes = (
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  tags: ReadonlyMap<ts.Node, Map<string, string>>,
) => {
  const candidates = sourceFile.statements.flatMap((statement): SymmetricType[] => {
    const isExplicit = tags.get(statement)?.has("symmetric") === true;
    if (!isTypeAliasDeclaration(statement)) return [];
    if (!isUnionTypeNode(statement.type)) {
      if (isExplicit) {
        throw new TlaTypeScriptError(
          "TLA.symmetric takes a union of distinct string literals",
          statement,
        );
      }
      return [];
    }
    const values = statement.type.types.flatMap((member) =>
      isLiteralTypeNode(member) &&
      isStringLiteral(member.literal) &&
      /^[A-Za-z_$][\w$]*$/.test(member.literal.text) &&
      !(member.literal.text in Object.prototype)
        ? [member.literal.text]
        : [],
    );
    if (new Set(values).size !== statement.type.types.length || values.length < 2) {
      if (isExplicit) {
        throw new TlaTypeScriptError(
          "TLA.symmetric takes a union of at least two distinct identifier string literals",
          statement,
        );
      }
      return [];
    }
    return [{ name: statement.name.text, values, explicit: isExplicit }];
  });
  const counts = new Map<string, number>();
  for (const value of candidates.flatMap((type) => type.values)) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const disjoint = candidates.filter((type) =>
    type.values.every((value) => counts.get(value) === 1),
  );
  const explicit = disjoint
    .filter((type) => type.explicit === true)
    .map((type) => {
      const found = findAsymmetry(sourceFile, checker, [type], false);
      return found === undefined ||
        !(isIdentifier(found) || isStringLiteralLike(found)) ||
        !type.values.includes(found.text)
        ? type
        : {
            ...type,
            named: {
              value: found.text,
              at: `${sourceFile.fileName}:${sourceFile.getLineAndCharacterOfPosition(found.getStart()).line + 1}`,
            },
          };
    });
  const implicit = getUnnamedTypes(
    sourceFile,
    checker,
    disjoint.filter((type) => type.explicit !== true),
  );
  return [...explicit, ...implicit];
};

const getCounted = (
  statement: ts.Statement,
  isState: (target: ts.Expression) => boolean,
  getLiterals: (node: ts.Node) => ts.Type[] | undefined,
): ts.Expression | undefined => {
  if (isForInStatement(statement)) {
    const body = isBlock(statement.statement)
      ? statement.statement.statements
      : [statement.statement];
    const counted = body.map((inner) => getCounted(inner, isState, getLiterals));
    const object = statement.expression;
    const hasKey =
      isObjectLiteralExpression(object) &&
      object.properties.some(
        (property) =>
          isShorthandPropertyAssignment(property) ||
          (isPropertyAssignment(property) &&
            !isComputedPropertyName(property.name) &&
            property.name.text !== "__proto__"),
      );
    return hasKey && counted.length > 0 && !counted.includes(undefined) ? counted[0] : undefined;
  }
  const expression = isExpressionStatement(statement) ? statement.expression : undefined;
  const isStepAssign =
    expression !== undefined &&
    isBinaryExpression(expression) &&
    (expression.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken ||
      expression.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken);
  const steps = isStepAssign
    ? getLiterals(expression.right)?.map((type) =>
        type.isNumberLiteral() && Number.isSafeInteger(type.value) ? type.value : 0,
      )
    : undefined;
  const target =
    expression !== undefined &&
    (isPrefixUnaryExpression(expression) || isPostfixUnaryExpression(expression)) &&
    (expression.operator === ts.SyntaxKind.PlusPlusToken ||
      expression.operator === ts.SyntaxKind.MinusMinusToken)
      ? expression.operand
      : isStepAssign &&
          steps !== undefined &&
          (steps.every((step) => step > 0) || steps.every((step) => step < 0))
        ? expression.left
        : undefined;
  return target !== undefined && isState(target) ? target : undefined;
};

const findEndlessCount = (
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  steps: readonly Exported[],
  called: readonly Exported[],
  isState: (target: ts.Expression) => boolean,
): ts.Expression | undefined => {
  const isInertStatement = (statement: ts.Statement) =>
    isFunctionDeclaration(statement) ||
    isTypeAliasDeclaration(statement) ||
    isInterfaceDeclaration(statement) ||
    isImportDeclaration(statement) ||
    isExportDeclaration(statement) ||
    (isExpressionStatement(statement) && isStringLiteral(statement.expression)) ||
    (isVariableStatement(statement) &&
      statement.declarationList.declarations.every(
        (declaration) =>
          declaration.initializer === undefined || isInertValue(declaration.initializer),
      ));
  const isInert = sourceFile.statements.every(isInertStatement);
  const isCaptured = (target: ts.Expression) => {
    const symbol = isIdentifier(target) ? checker.getSymbolAtLocation(target) : undefined;
    const declaration = symbol?.valueDeclaration;
    if (declaration === undefined || !isVariableDeclaration(declaration)) return false;
    const scope = ts.findAncestor(declaration, isFunctionLike);
    const isSealed = (node: ts.Node): boolean =>
      (!isIdentifier(node) ||
        node === target ||
        node === declaration.name ||
        checker.getSymbolAtLocation(node) !== symbol) &&
      ts.forEachChild(node, (child) => (isSealed(child) ? undefined : true)) === undefined;
    return (
      scope !== undefined &&
      (declaration.parent.flags & ts.NodeFlags.Let) !== 0 &&
      declaration.initializer !== undefined &&
      isNumericLiteral(declaration.initializer) &&
      Number.isSafeInteger(Number(declaration.initializer.text)) &&
      ts.findAncestor(target, isFunctionLike) !== scope &&
      isSealed(scope)
    );
  };
  // The values of a type that is a union of literals, which TLC takes each of.
  const getLiterals = (node: ts.Node) => {
    const type = checker.getTypeAtLocation(node);
    const types = type.isUnion() ? type.types : [type];
    return types.every(
      (inner) => inner.isLiteral() || (inner.flags & ts.TypeFlags.BooleanLiteral) !== 0,
    )
      ? types
      : undefined;
  };
  const getCounts = (definition: Exported, isCounted: (target: ts.Expression) => boolean) => {
    const node = definition.node;
    const body = "body" in node && node.body !== undefined ? node.body : definition.body;
    return !node.parameters.every((parameter) => getLiterals(parameter.name) !== undefined)
      ? [undefined]
      : (isBlock(body) ? body.statements : [ts.factory.createExpressionStatement(body)]).map(
          (statement) => getCounted(statement, isCounted, getLiterals),
        );
  };
  const counts = isInert ? steps.map((definition) => getCounts(definition, isState)) : [];
  const counted = counts.flat().at(0);
  return counted !== undefined && !counts.some((count) => count.includes(undefined))
    ? counted
    : called
        .map((definition) => getCounts(definition, isCaptured))
        .find((count) => count.length > 0 && !count.includes(undefined))
        ?.at(0);
};
