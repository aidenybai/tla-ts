import ts from "@typescript/typescript6";
import { isProcessDeclared, isProcessExit } from "../common-js";
import { findTimerValue, getBoundNames, hasModifier } from "../context";
import { parseFile } from "../program";
import type { ProgramSystem } from "../system";
import { getWritten } from "./frame";
import { hasIdentifier } from "./guards";
import { foldNames } from "./library";
import { createModuleResolver, resolveTypedModule } from "./resolve";

const SK = ts.SyntaxKind;
const NF = ts.NodeFlags;
const forEachChild = ts.forEachChild;

export const LOWERED_DEFINITIONS =
  foldNames(String.raw`LowerStop(what) == Assert(FALSE, "tla-ts can't keep " \o what \o " in a model's lowered state yet")
RECURSIVE KeyedValues(_, _)
KeyedValues(keys, values) == IF keys = <<>> THEN <<>> ELSE (Head(keys) :> Head(values)) @@ KeyedValues(Tail(keys), Tail(values))
LObj(keys, values) == [type |-> "lobject", keys |-> keys, vals |-> KeyedValues(keys, values)]
\* The objects a value lowers to, made in the state s: [s, v].
RECURSIVE MaterializeValue(_, _)
RECURSIVE MaterializeList(_, _)
MaterializeList(s, list) ==
  IF list = <<>> THEN [s |-> s, args |-> <<>>]
  ELSE LET head == MaterializeValue(s, Head(list))
           rest == MaterializeList(head.s, Tail(list))
       IN [s |-> rest.s, args |-> <<head.v>> \o rest.args]
\* The symmetric values that a lowered set, map's keys, or object's keys holds, in their declared
\* order, which no step of a symmetric model reads.
SymmetricIn(set) == SelectSeq(SymmetricOrder, LAMBDA m : m \in set)
MaterializeValue(s, v) ==
  CASE v.type = "lsymmetric" -> [s |-> s, v |-> Str(SymmetricUnits(v.value))]
    [] v.type = "lsymobject" ->
         LET keys == SymmetricIn(DOMAIN v.vals)
             e == MaterializeList(s, [i \in DOMAIN keys |-> v.vals[keys[i]]])
         IN NewRecord(e.s, [i \in DOMAIN keys |-> <<Str(SymmetricUnits(keys[i])), e.args[i]>>])
    [] v.type = "lsymset" ->
         LET elems == SymmetricIn(v.elems) IN
         NewSet(s, [i \in DOMAIN elems |-> Str(SymmetricUnits(elems[i]))])
    [] v.type = "lsymmap" ->
         LET keys == SymmetricIn(DOMAIN v.vals)
             e == MaterializeList(s, [i \in DOMAIN keys |-> v.vals[keys[i]]])
         IN NewMap(e.s, [i \in DOMAIN keys |-> [key |-> Str(SymmetricUnits(keys[i])), value |-> e.args[i]]])
    [] v.type = "lobject" ->
         LET e == MaterializeList(s, [i \in DOMAIN v.keys |-> v.vals[v.keys[i]]])
         IN NewRecord(e.s, [i \in DOMAIN v.keys |-> <<Str(v.keys[i]), e.args[i]>>])
    [] v.type = "larray" -> LET e == MaterializeList(s, v.elems) IN NewArray(e.s, e.args)
    [] v.type = "lset" -> LET e == MaterializeList(s, v.elems) IN NewSet(e.s, e.args)
    [] v.type = "lmap" ->
         LET k == MaterializeList(s, v.keys)
             e == MaterializeList(k.s, v.vals)
         IN NewMap(e.s, [i \in DOMAIN v.keys |-> [key |-> k.args[i], value |-> e.args[i]]])
    [] OTHER -> [s |-> s, v |-> v]
\* An object as the canonical form keeps it: without the buckets that deletes emptied, or a Set's
\* or a Map's deleted entries.
NormalObject(o) ==
  LET kept == [o EXCEPT !.props = [b \in {c \in DOMAIN @ : DOMAIN @[c] # {}} |-> @[b]]] IN
  CASE o.class = "set" -> [kept EXCEPT !.slots.setData = SelectSeq(@, LAMBDA e : e # Empty)]
    [] o.class = "map" -> [kept EXCEPT !.slots.mapData = SelectSeq(@, LAMBDA e : e # Empty)]
    [] OTHER -> kept
\* The lowered value of v in s and the ids of the objects it reaches, in order: [v, ids].
RECURSIVE LowerValue(_, _, _)
RECURSIVE LowerList(_, _, _)
LowerList(s, list, depth) ==
  IF list = <<>> THEN [vs |-> <<>>, ids |-> <<>>]
  ELSE LET head == LowerValue(s, Head(list), depth)
           rest == LowerList(s, Tail(list), depth)
       IN [vs |-> <<head.v>> \o rest.vs, ids |-> head.ids \o rest.ids]
DataOf(o, k) == o.props[PropBucket(k)][k].value
\* Whether a value is a symmetric value's string.
IsSymmetric(v) == v.type = "string" /\ SymmetricOf(v.value) # Empty
LowerValue(s, v, depth) ==
  IF IsRandomValue(v) THEN LowerStop("a value made from Math.random")
  ELSE IF IsClock(v) THEN LowerStop("a time the host's clock gives")
  ELSE IF IsSymmetric(v) THEN [v |-> [type |-> "lsymmetric", value |-> SymmetricOf(v.value)], ids |-> <<>>]
  ELSE IF v.type # "object" THEN [v |-> v, ids |-> <<>>]
  ELSE IF depth > 64 THEN LowerStop("an object that holds itself")
  ELSE
  LET o == NormalObject(O(s, v)) IN
  CASE o.class = "ordinary" ->
         LET keys == OwnKeysOf(o)
             raw == [i \in DOMAIN keys |-> DataOf(o, keys[i])]
         IN IF \E i \in DOMAIN keys : ~IsString(keys[i]) THEN LowerStop("an object with a symbol key")
            ELSE IF "randomKeys" \in DOMAIN o THEN LowerStop("an object with a key made from Math.random")
            ELSE IF o # WithDataProps(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]),
                                      [i \in DOMAIN keys |-> <<keys[i], raw[i]>>])
            THEN LowerStop("an object other than one of data properties")
            ELSE LET e == LowerList(s, raw, depth + 1)
                     symmetric == {i \in DOMAIN keys : IsSymmetric(keys[i])}
                 IN IF symmetric = {} THEN [v |-> LObj([i \in DOMAIN keys |-> keys[i].value], e.vs), ids |-> <<v.id>> \o e.ids]
                    ELSE IF symmetric # DOMAIN keys THEN LowerStop("an object of a symmetric value's key and another key")
                    ELSE [v |-> [type |-> "lsymobject", vals |-> [m \in {SymmetricOf(keys[i].value) : i \in DOMAIN keys} |->
                                   e.vs[CHOOSE i \in DOMAIN keys : SymmetricOf(keys[i].value) = m]]],
                          ids |-> <<v.id>> \o e.ids]
    [] o.class = "array" ->
         LET length == DataOf(o, SV("length"))
             n == NumToInt(length.value)
             key(i) == Str(NumToString(NumFromInt(i - 1)))
         IN IF ~NumIsIntegral(length.value) \/ ~NumFitsInt(length.value) \/ n > 65536
               \/ \E i \in 1..n : ~HasProp(o, key(i))
            THEN LowerStop("an array with holes")
            ELSE LET raw == [i \in 1..n |-> DataOf(o, key(i))]
                     shape == [AddIndexProps(PutProp(MakeObject(Intrinsic(s, "ArrayPrototype"), "array", [none |-> TRUE]),
                                                     SV("length"), DataDesc(IntV(0), TRUE, FALSE, FALSE)), raw, 1)
                               EXCEPT !.props[NamedBucket][SV("length")].value = IntV(n)]
                 IN IF o # shape THEN LowerStop("an array other than one of data elements")
                    ELSE LET e == LowerList(s, raw, depth + 1)
                         IN [v |-> [type |-> "larray", elems |-> e.vs], ids |-> <<v.id>> \o e.ids]
    [] o.class = "set" ->
         IF o # MakeObject(Intrinsic(s, "SetPrototype"), "set", [setData |-> o.slots.setData])
         THEN LowerStop("a Set with properties")
         ELSE LET e == LowerList(s, o.slots.setData, depth + 1)
                  symmetric == {i \in DOMAIN o.slots.setData : IsSymmetric(o.slots.setData[i])}
              IN IF symmetric = {} \/ o.slots.setData = <<>> THEN [v |-> [type |-> "lset", elems |-> e.vs], ids |-> <<v.id>> \o e.ids]
                 ELSE IF symmetric # DOMAIN o.slots.setData THEN LowerStop("a Set of a symmetric value and another value")
                 ELSE [v |-> [type |-> "lsymset", elems |-> {e.vs[i].value : i \in DOMAIN e.vs}], ids |-> <<v.id>> \o e.ids]
    [] o.class = "map" ->
         IF o # MakeObject(Intrinsic(s, "MapPrototype"), "map", [mapData |-> o.slots.mapData])
         THEN LowerStop("a Map with properties")
         ELSE LET entries == o.slots.mapData
                  k == LowerList(s, [i \in DOMAIN entries |-> entries[i].key], depth + 1)
                  e == LowerList(s, [i \in DOMAIN entries |-> entries[i].value], depth + 1)
                  symmetric == {i \in DOMAIN entries : IsSymmetric(entries[i].key)}
              IN IF symmetric = {} \/ entries = <<>> THEN [v |-> [type |-> "lmap", keys |-> k.vs, vals |-> e.vs], ids |-> <<v.id>> \o k.ids \o e.ids]
                 ELSE IF symmetric # DOMAIN entries THEN LowerStop("a Map of a symmetric value's key and another key")
                 ELSE [v |-> [type |-> "lsymmap", vals |-> [m \in {k.vs[i].value : i \in DOMAIN entries} |->
                                e.vs[CHOOSE i \in DOMAIN entries : k.vs[i].value = m]]],
                       ids |-> <<v.id>> \o k.ids \o e.ids]
    [] OTHER -> LowerStop("an object of class " \o o.class)
\* Whether a step's state s left base as it was, but for the bindings the model lowers, whose
\* declarative environment, at e, is env without them: every object and environment of base, and
\* every other part of the state.
BaseKept(base, e, s, env) ==
  /\ [s EXCEPT !.objs = base.objs, !.envs = base.envs, !.envsHeld = base.envsHeld,
               !.written = base.written, !.writeMark = base.writeMark, !.out = base.out] = base
  /\ env = E(base, e)
  /\ \A i \in 1..base.envs.size : i = e \/ HeapGet(s.envs, i) = HeapGet(base.envs, i)
  /\ \A p \in DOMAIN base.objs.pages :
       LET page == base.objs.pages[p] IN
       IF Len(s.objs.pages[p]) = Len(page) THEN s.objs.pages[p] = page ELSE SubSeq(s.objs.pages[p], 1, Len(page)) = page`);

const TLA_WORDS = new Set(
  "ASSUME ASSUMPTION AXIOM BOOLEAN CASE CHOOSE CONSTANT CONSTANTS DOMAIN ELSE ENABLED EXCEPT EXTENDS IF IN INSTANCE LET LOCAL MODULE OTHER STRING SUBSET THEN THEOREM UNCHANGED UNION VARIABLE VARIABLES WITH WF_ SF_ LAMBDA TRUE FALSE".split(
    " ",
  ),
);

const HEAP_NAMES = new Set([
  "Error",
  "AggregateError",
  "EvalError",
  "QuotaExceededError",
  "RangeError",
  "ReferenceError",
  "SuppressedError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "Promise",
  "then",
  "setTimeout",
  "WeakMap",
  "WeakSet",
  "WeakRef",
  "FinalizationRegistry",
  "RegExp",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "Intl",
]);

const HEAP_OBJECT_CALLS = new Set([
  "create",
  "defineProperties",
  "defineProperty",
  "freeze",
  "preventExtensions",
  "seal",
  "setPrototypeOf",
]);

const PASSING_OPERATORS = new Set([
  SK.EqualsToken,
  SK.CommaToken,
  SK.AmpersandAmpersandToken,
  SK.BarBarToken,
  SK.QuestionQuestionToken,
  SK.AmpersandAmpersandEqualsToken,
  SK.BarBarEqualsToken,
  SK.QuestionQuestionEqualsToken,
]);

export const getExitCondition = (statement: ts.Statement) => {
  if (!ts.isIfStatement(statement) || statement.elseStatement !== undefined) return undefined;
  const branch = statement.thenStatement;
  const body = ts.isBlock(branch) && branch.statements.length === 1 ? branch.statements[0] : branch;
  return isProcessExit(body) ? statement.expression : undefined;
};

export type PureConstantValue =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" }
  | { kind: "undefined" };

export type PureFunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

export interface PureImportedModule {
  id: string;
  functions: ReadonlyMap<string, PureFunctionNode>;
  constants: ReadonlyMap<string, PureConstantValue>;
  exports: ReadonlyMap<string, { kind: "function" | "constant"; localName: string }>;
  imports: ReadonlyMap<string, { module: PureImportedModule; exportName: string }>;
}

export interface PureImportGraph {
  entryImports: ReadonlyMap<string, { module: PureImportedModule; exportName: string }>;
}

const IMPURE_MODULE_GLOBALS = new Set([
  "globalThis",
  "window",
  "self",
  "global",
  "process",
  "console",
  "Reflect",
  "Proxy",
  "eval",
  "Date",
  "performance",
  "Function",
]);

const isUsingHeapAst = (node: ts.Node): boolean =>
  node.kind === SK.AsyncKeyword ||
  ts.isCatchClause(node) ||
  ts.isRegularExpressionLiteral(node) ||
  (ts.isIdentifier(node) && HEAP_NAMES.has(node.text)) ||
  (forEachChild(node, isUsingHeapAst) ?? false);

const isReadingImpureModuleGlobal = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) && IMPURE_MODULE_GLOBALS.has(node.text)) ||
  (ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "Math" &&
    ts.isIdentifier(node.name) &&
    node.name.text === "random") ||
  (ts.isMetaProperty(node) && node.keywordToken === SK.ImportKeyword) ||
  (forEachChild(node, isReadingImpureModuleGlobal) ?? false);

const isMutatingPrototypeAtInit = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) &&
    (node.text === "prototype" || node.text === "__proto__" || node.text === "Reflect")) ||
  (ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "Object" &&
    ts.isIdentifier(node.name) &&
    (node.name.text === "assign" ||
      node.name.text === "setPrototypeOf" ||
      node.name.text === "defineProperty" ||
      node.name.text === "defineProperties")) ||
  (forEachChild(node, isMutatingPrototypeAtInit) ?? false);

const evalPureConstant = (
  node: ts.Expression,
  constants: ReadonlyMap<string, PureConstantValue>,
): PureConstantValue | undefined => {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    return evalPureConstant(node.expression, constants);
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return { kind: "string", value: node.text };
  }
  if (ts.isNumericLiteral(node)) {
    return { kind: "number", value: Number(node.text) };
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    (node.operator === SK.MinusToken || node.operator === SK.PlusToken)
  ) {
    const inner = evalPureConstant(node.operand, constants);
    if (inner?.kind === "number") {
      return {
        kind: "number",
        value: node.operator === SK.MinusToken ? -inner.value : inner.value,
      };
    }
    return undefined;
  }
  if (node.kind === SK.TrueKeyword) return { kind: "boolean", value: true };
  if (node.kind === SK.FalseKeyword) return { kind: "boolean", value: false };
  if (node.kind === SK.NullKeyword) return { kind: "null" };
  if (ts.isIdentifier(node)) {
    if (node.text === "undefined") return { kind: "undefined" };
    return constants.get(node.text);
  }
  return undefined;
};

const isReadingName = (node: ts.Node, isRead: (name: string) => boolean): boolean =>
  ts.isPropertyAccessExpression(node)
    ? isReadingName(node.expression, isRead)
    : (ts.isIdentifier(node) && isRead(node.text)) ||
      (forEachChild(node, (child) => isReadingName(child, isRead)) ?? false);

interface ModuleImport {
  specifier: ts.StringLiteral;
  exportName: string;
}

interface ModuleFile extends PureImportedModule {
  path: string;
  names: ReadonlySet<string>;
  imports: Map<string, { module: ModuleFile; exportName: string }>;
  unresolved: ReadonlyMap<string, ModuleImport>;
}

const getNamedImports = (node: ts.ImportDeclaration) => {
  const names = new Map<string, ModuleImport>();
  const bindings = node.importClause?.namedBindings;
  if (
    node.importClause?.isTypeOnly === true ||
    bindings === undefined ||
    !ts.isNamedImports(bindings) ||
    !ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return names;
  }
  for (const element of bindings.elements) {
    if (element.isTypeOnly) continue;
    names.set(element.name.text, {
      specifier: node.moduleSpecifier,
      exportName: (element.propertyName ?? element.name).text,
    });
  }
  return names;
};

const getAssignedNames = (file: ts.SourceFile) => {
  const assigned = new Set<string>();
  const addNames = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) assigned.add(node.text);
    forEachChild(node, addNames);
  };
  const visit = (node: ts.Node): void => {
    const written =
      ts.isForOfStatement(node) || ts.isForInStatement(node) ? node.initializer : getWritten(node);
    if (written !== undefined) addNames(written);
    forEachChild(node, visit);
  };
  visit(file);
  return assigned;
};

export const hasOtherName = (node: ts.Node, name: string) =>
  ts.isFunctionExpression(node) && node.name !== undefined && node.name.text !== name;

const isPlainFunction = (node: ts.Node): node is PureFunctionNode =>
  (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
  node.body !== undefined &&
  node.asteriskToken === undefined &&
  !hasModifier(node, SK.AsyncKeyword) &&
  !hasModifier(node, SK.DefaultKeyword);

const readModuleFile = (id: string, path: string, content: string): ModuleFile => {
  const file = parseFile(path, content);
  const assigned = getAssignedNames(file);
  const isEvaluating = hasIdentifier(file, ["eval"]);
  const names = new Set<string>();
  const functions = new Map<string, PureFunctionNode>();
  const constants = new Map<string, PureConstantValue>();
  const unresolved = new Map<string, ModuleImport>();
  const exported = new Map<string, string>();
  const addNames = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node)) {
      for (const name of getBoundNames(node.name)) names.add(name.text);
    }
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isImportClause(node) ||
        ts.isNamespaceImport(node) ||
        (ts.isImportSpecifier(node) && !node.isTypeOnly)) &&
      node.name !== undefined
    ) {
      names.add(node.name.text);
    }
    if (!ts.isFunctionLike(node)) forEachChild(node, addNames);
  };
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      if (statement.importClause?.isTypeOnly === true) continue;
      for (const [name, target] of getNamedImports(statement)) unresolved.set(name, target);
    }
    addNames(statement);
    const isExported = hasModifier(statement, SK.ExportKeyword);
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      const name = statement.name.text;
      if (!isPlainFunction(statement) || isEvaluating || assigned.has(name)) continue;
      functions.set(name, statement);
      if (isExported) exported.set(name, name);
    }
    if (
      ts.isVariableStatement(statement) &&
      (statement.declarationList.flags & NF.BlockScoped) === NF.Const
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
        const name = declaration.name.text;
        const constant = evalPureConstant(declaration.initializer, constants);
        if (
          isPlainFunction(declaration.initializer) &&
          !hasOtherName(declaration.initializer, name)
        ) {
          functions.set(name, declaration.initializer);
        }
        if (constant !== undefined) constants.set(name, constant);
        if (isExported) exported.set(name, name);
      }
    }
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        exported.set(element.name.text, (element.propertyName ?? element.name).text);
      }
    }
  }
  const exports = new Map<string, { kind: "function" | "constant"; localName: string }>();
  for (const [name, localName] of exported) {
    if (functions.has(localName)) exports.set(name, { kind: "function", localName });
    if (constants.has(localName)) exports.set(name, { kind: "constant", localName });
  }
  return { id, path, names, functions, constants, exports, imports: new Map(), unresolved };
};

export const resolvePureImportedModules = (
  entryFile: ts.SourceFile,
  entryFileName: string,
  system: ProgramSystem,
): PureImportGraph | undefined => {
  const loaded = new Map<string, ModuleFile | undefined>();
  const visited = new Set<PureFunctionNode>();
  const loadModule = (fileName: string, specifier: ts.StringLiteral): ModuleFile | undefined => {
    let path: string | undefined;
    try {
      path = resolveTypedModule(
        createModuleResolver(fileName, system),
        specifier,
        false,
        fileName,
        system,
      );
    } catch {
      return undefined;
    }
    if (path === undefined || path.includes("/node_modules/") || path.startsWith("node:")) {
      return undefined;
    }
    if (loaded.has(path)) return loaded.get(path);
    const content = system.readFile(path);
    const module =
      content === undefined ? undefined : readModuleFile(`m${loaded.size + 1}`, path, content);
    loaded.set(path, module);
    return module;
  };
  const resolveImport = (fileName: string, target: ModuleImport) => {
    const module = loadModule(fileName, target.specifier);
    const exported = module?.exports.get(target.exportName);
    if (module === undefined || exported === undefined) return undefined;
    return isPureName(module, exported.localName)
      ? { module, exportName: target.exportName }
      : undefined;
  };
  const isPureName = (module: ModuleFile, name: string): boolean => {
    const target = module.unresolved.get(name);
    if (target !== undefined) {
      if (module.imports.has(name)) return true;
      const resolved = resolveImport(module.path, target);
      if (resolved !== undefined) module.imports.set(name, resolved);
      return resolved !== undefined;
    }
    const body = module.functions.get(name);
    if (body === undefined) return module.constants.has(name) || !module.names.has(name);
    if (visited.has(body)) return true;
    visited.add(body);
    return (
      !isUsingHeapAst(body) &&
      !isReadingImpureModuleGlobal(body) &&
      findTimerValue(body) === undefined &&
      !isReadingName(body, (inner) => !isPureName(module, inner))
    );
  };

  const entryImports = new Map<string, { module: ModuleFile; exportName: string }>();
  const unresolved = new Map<string, ModuleImport>();
  for (const statement of entryFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly === true) continue;
    if (
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.importClause === undefined ||
      statement.importClause.name !== undefined ||
      statement.importClause.namedBindings === undefined ||
      !ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      return undefined;
    }
    for (const [name, target] of getNamedImports(statement)) unresolved.set(name, target);
  }
  const isImpureImport = (name: string) => {
    const target = unresolved.get(name);
    if (target === undefined || entryImports.has(name)) return false;
    const resolved = resolveImport(entryFileName, target);
    if (resolved !== undefined) entryImports.set(name, resolved);
    return resolved === undefined;
  };
  return entryFile.statements.some(
    (statement) => !ts.isImportDeclaration(statement) && isReadingName(statement, isImpureImport),
  )
    ? undefined
    : { entryImports };
};

export const getLoweredBindings = (
  file: ts.SourceFile,
  chosen: ReadonlySet<string>,
  pureImports?: PureImportGraph,
) => {
  const functions = new Set<string>();
  const importedPrimitives = new Set<string>();
  if (pureImports !== undefined) {
    for (const [localName, target] of pureImports.entryImports) {
      const exp = target.module.exports.get(target.exportName);
      if (exp?.kind === "function") functions.add(localName);
      else if (exp?.kind === "constant") importedPrimitives.add(localName);
    }
  }
  const bindings: { name: string; initializer: ts.Expression | undefined }[] = [];
  const isFunction = (node: ts.Expression | undefined) =>
    node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
  const isExiting = !isProcessDeclared(file);
  const undeclared = new Set(
    file.statements.flatMap((statement) =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap((declaration) =>
            ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
          )
        : [],
    ),
  );
  const bodies = new Map<string, ts.Node>();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      bodies.set(statement.name.text, statement);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && isFunction(declaration.initializer)) {
          bodies.set(declaration.name.text, declaration);
        }
      }
    }
  }
  let isGuarded = false;
  const visited = new Set<ts.Node>();
  const isReadingUndeclared = (node: ts.Node): boolean => {
    if (ts.isIdentifier(node) && undeclared.has(node.text)) return true;
    const body = ts.isIdentifier(node) ? bodies.get(node.text) : undefined;
    if (body !== undefined && !visited.has(body)) {
      visited.add(body);
      if (isReadingUndeclared(body)) return true;
    }
    return forEachChild(node, isReadingUndeclared) ?? false;
  };
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      functions.add(statement.name.text);
      continue;
    }
    if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) continue;
    if (ts.isImportDeclaration(statement)) {
      if (statement.importClause?.isTypeOnly === true || pureImports !== undefined) continue;
      return undefined;
    }
    const condition = isExiting ? getExitCondition(statement) : undefined;
    if (condition !== undefined && !isReadingUndeclared(condition)) {
      isGuarded = true;
      continue;
    }
    if (
      !ts.isVariableStatement(statement) ||
      (statement.declarationList.flags & NF.BlockScoped) === 0 ||
      hasModifier(statement, SK.DeclareKeyword)
    ) {
      return undefined;
    }
    const isConst = (statement.declarationList.flags & NF.Const) !== 0;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) return undefined;
      const name = declaration.name.text;
      undeclared.delete(name);
      if (isFunction(declaration.initializer)) {
        if (!isConst) return undefined;
        functions.add(name);
      } else {
        if (isGuarded) return undefined;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || TLA_WORDS.has(name)) return undefined;
        bindings.push({ name, initializer: declaration.initializer });
      }
    }
  }
  const isUsingHeap = (node: ts.Node): boolean =>
    node.kind === SK.AsyncKeyword ||
    ts.isCatchClause(node) ||
    ts.isRegularExpressionLiteral(node) ||
    (ts.isIdentifier(node) && HEAP_NAMES.has(node.text)) ||
    (forEachChild(node, isUsingHeap) ?? false);
  if (isUsingHeap(file)) return undefined;
  const isReading = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && (chosen.has(node.text) || functions.has(node.text))) ||
    ts.isClassLike(node) ||
    (forEachChild(node, isReading) ?? false);
  const names = new Set(bindings.map((binding) => binding.name));
  const primitives = new Set<string>(importedPrimitives);
  const isPrimitive = (node: ts.Expression): boolean =>
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
      ? isPrimitive(node.expression)
      : ts.isConditionalExpression(node)
        ? isPrimitive(node.whenTrue) && isPrimitive(node.whenFalse)
        : ts.isBinaryExpression(node) && PASSING_OPERATORS.has(node.operatorToken.kind)
          ? isPrimitive(node.left) && isPrimitive(node.right)
          : ts.isLiteralExpression(node) ||
            ts.isTemplateExpression(node) ||
            ts.isPrefixUnaryExpression(node) ||
            ts.isPostfixUnaryExpression(node) ||
            ts.isTypeOfExpression(node) ||
            ts.isBinaryExpression(node) ||
            node.kind === SK.TrueKeyword ||
            node.kind === SK.FalseKeyword ||
            node.kind === SK.NullKeyword ||
            (ts.isIdentifier(node) && (node.text === "undefined" || primitives.has(node.text)));
  for (const binding of bindings) {
    if (binding.initializer === undefined || isPrimitive(binding.initializer)) {
      primitives.add(binding.name);
    }
  }
  const isReadingObject = (node: ts.Node): boolean =>
    ts.isPropertyAccessExpression(node)
      ? isReadingObject(node.expression)
      : ts.isPropertyAssignment(node)
        ? isReadingObject(node.initializer)
        : (ts.isIdentifier(node) && names.has(node.text) && !primitives.has(node.text)) ||
          (forEachChild(node, isReadingObject) ?? false);
  const isReadingSymbol = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && node.text === "Symbol") ||
    (forEachChild(node, isReadingSymbol) ?? false);
  const isHeldOnHeap = (node: ts.Expression): boolean =>
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isSpreadElement(node)
      ? isHeldOnHeap(node.expression)
      : ts.isConditionalExpression(node)
        ? isHeldOnHeap(node.whenTrue) || isHeldOnHeap(node.whenFalse)
        : ts.isBinaryExpression(node) && PASSING_OPERATORS.has(node.operatorToken.kind)
          ? isHeldOnHeap(node.left) || isHeldOnHeap(node.right)
          : ts.isObjectLiteralExpression(node)
            ? node.properties.some((property) =>
                ts.isPropertyAssignment(property)
                  ? (ts.isComputedPropertyName(property.name)
                      ? isReadingSymbol(property.name)
                      : property.name.text === "__proto__") || isHeldOnHeap(property.initializer)
                  : ts.isSpreadAssignment(property)
                    ? isHeldOnHeap(property.expression)
                    : !ts.isShorthandPropertyAssignment(property),
              )
            : ts.isArrayLiteralExpression(node)
              ? node.elements.some(
                  (element) => ts.isOmittedExpression(element) || isHeldOnHeap(element),
                )
              : ts.isNewExpression(node) && ts.isIdentifier(node.expression)
                ? node.expression.text === "Date" ||
                  ((node.expression.text === "Map" || node.expression.text === "Set") &&
                    (node.arguments ?? []).some(isHeldOnHeap))
                : ts.isCallExpression(node)
                  ? ts.isPropertyAccessExpression(node.expression) &&
                    ts.isIdentifier(node.expression.expression) &&
                    node.expression.expression.text === "Object" &&
                    HEAP_OBJECT_CALLS.has(node.expression.name.text)
                  : ts.isArrowFunction(node) || ts.isFunctionExpression(node);
  return bindings.some(
    (binding) =>
      binding.initializer !== undefined &&
      (isReading(binding.initializer) ||
        isReadingObject(binding.initializer) ||
        isHeldOnHeap(binding.initializer) ||
        isMutatingPrototypeAtInit(binding.initializer)),
  ) || bindings.length === 0
    ? undefined
    : bindings.map((binding) => binding.name);
};
