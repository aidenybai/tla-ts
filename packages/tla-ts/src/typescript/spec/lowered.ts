import ts from "@typescript/typescript6";
import { isProcessDeclared, isProcessExit } from "../common-js";
import { hasModifier } from "../context";
import { foldNames } from "./library";
import { isReference } from "./locals";
import { type HeldInstance, isPlainMember, isWritten } from "./lowered-instance";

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
  IF IsRandomValue(v) THEN LowerStop(IF NowIn(<<v>>) THEN "a text of the time now" ELSE IF StackIn(<<v>>) THEN "an error's stack" ELSE "a value made from Math.random")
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
  "Proxy",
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

const TESTING_METHODS = new Set(["exec", "test"]);

const MATCHING_METHODS = new Set(["match", "matchAll", "replace", "replaceAll", "search", "split"]);

const HOST_NAMES = new Set(["atob", "btoa", "console", "process", "structuredClone"]);

const ELEMENT_METHODS = new Set(["at", "find", "findLast", "get", "pop", "shift"]);

const LIST_CHANGES = new Set([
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

const TAKING_METHODS = new Set([
  ...ELEMENT_METHODS,
  "concat",
  "filter",
  "slice",
  "toReversed",
  "toSorted",
  "toSpliced",
  "with",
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

const getImportedNames = (statement: ts.ImportDeclaration) => {
  const clause = statement.importClause;
  const named = clause?.namedBindings;
  return [
    ...(clause?.name === undefined ? [] : [clause.name.text]),
    ...(named === undefined
      ? []
      : ts.isNamespaceImport(named)
        ? [named.name.text]
        : named.elements.map((element) => element.name.text)),
  ];
};

const isMatched = (node: ts.Node) =>
  ts.isPropertyAccessExpression(node.parent)
    ? node.parent.expression === node &&
      TESTING_METHODS.has(node.parent.name.text) &&
      ts.isCallExpression(node.parent.parent) &&
      node.parent.parent.expression === node.parent
    : ts.isCallExpression(node.parent) &&
      node.parent.arguments[0] === node &&
      ts.isPropertyAccessExpression(node.parent.expression) &&
      MATCHING_METHODS.has(node.parent.expression.name.text);

const isPattern = (declaration: ts.VariableDeclaration) =>
  declaration.initializer !== undefined &&
  ts.isRegularExpressionLiteral(declaration.initializer) &&
  !/[gy][a-z]*$/.test(declaration.initializer.text);

export const isMatching = (node: ts.Node): boolean =>
  ts.isRegularExpressionLiteral(node) ||
  (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly !== true) ||
  (ts.isPropertyAccessExpression(node) &&
    ["match", "matchAll", "search"].includes(node.name.text)) ||
  (forEachChild(node, isMatching) ?? false);

const isAccess = (node: ts.Node) =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

const isCalled = (node: ts.Node) =>
  ts.isCallExpression(node.parent) && node.parent.expression === node;

const isChanged = (node: ts.Node): boolean => {
  let current = node;
  for (;;) {
    if (isAccess(current.parent)) {
      if (current.parent.expression !== current) return false;
      if (
        isWritten(current.parent) ||
        (isCalled(current.parent) &&
          ts.isPropertyAccessExpression(current.parent) &&
          LIST_CHANGES.has(current.parent.name.text))
      )
        return true;
      current = current.parent;
      continue;
    }
    if (
      !(
        ts.isParenthesizedExpression(current.parent) ||
        ts.isAsExpression(current.parent) ||
        ts.isNonNullExpression(current.parent)
      )
    )
      return false;
    current = current.parent;
  }
};

export const isFreezing = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "Object" &&
  node.expression.name.text === "freeze";

const isChangingThis = (node: ts.Node): boolean =>
  (node.kind === SK.ThisKeyword && isChanged(node)) ||
  (forEachChild(node, isChangingThis) ?? false);

const getPlainLiteral = (node: ts.Expression): ts.Expression => {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  )
    current = current.expression;
  return current;
};

const getLiteral = (node: ts.Expression): ts.Expression => {
  let current = node;
  for (;;) {
    const literal = getPlainLiteral(current);
    if (!isFreezing(literal)) return literal;
    current = literal.arguments[0];
  }
};

export const getChangedObject = (file: ts.SourceFile): HeldInstance | undefined => {
  const objects = file.statements.flatMap((statement) => {
    if (
      !ts.isVariableStatement(statement) ||
      statement.declarationList.declarations.length !== 1 ||
      (statement.declarationList.flags & NF.BlockScoped) !== NF.Const
    ) {
      return [];
    }
    const declaration = statement.declarationList.declarations[0];
    const name = declaration.name;
    const object = declaration.initializer && getPlainLiteral(declaration.initializer);
    if (!ts.isIdentifier(name) || object === undefined || !ts.isObjectLiteralExpression(object)) {
      return [];
    }
    const isHoldingFunction = object.properties.some((property) =>
      ts.isFunctionLike(
        ts.isPropertyAssignment(property) ? getPlainLiteral(property.initializer) : property,
      ),
    );
    const isChanging = (node: ts.Node): boolean =>
      (ts.isIdentifier(node) && node.text === name.text && isReference(node) && isChanged(node)) ||
      (forEachChild(node, isChanging) ?? false);
    return isHoldingFunction && (isChangingThis(object) || isChanging(file))
      ? [{ kind: "object" as const, object, instance: name.text, parameters: [] }]
      : [];
  });
  return objects.length === 1 ? objects[0] : undefined;
};

const getMembers = (node: ts.Expression, name: string | undefined): ts.Expression[] => {
  const members = getLiteral(node);
  return ts.isArrayLiteralExpression(members)
    ? [...members.elements]
    : ts.isObjectLiteralExpression(members)
      ? members.properties.flatMap((property) =>
          ts.isPropertyAssignment(property) &&
          (name === undefined ||
            ts.isComputedPropertyName(property.name) ||
            property.name.text === name)
            ? [property.initializer]
            : [],
        )
      : [];
};

const COPYING_METHODS = new Set([
  "concat",
  "filter",
  "flatMap",
  "from",
  "map",
  "slice",
  "split",
  "toReversed",
  "toSorted",
  "toSpliced",
  "with",
]);

const isNew = (node: ts.Expression): boolean => {
  const literal = getLiteral(node);
  return ts.isConditionalExpression(literal)
    ? isNew(literal.whenTrue) && isNew(literal.whenFalse)
    : ts.isArrayLiteralExpression(literal) ||
        ts.isObjectLiteralExpression(literal) ||
        ts.isNewExpression(literal) ||
        (ts.isCallExpression(literal) &&
          ts.isPropertyAccessExpression(literal.expression) &&
          COPYING_METHODS.has(literal.expression.name.text));
};

const getRootName = (node: ts.Expression): string | undefined => {
  let current = node;
  for (;;) {
    if (ts.isIdentifier(current)) return current.text;
    if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
      current = current.expression;
      continue;
    }
    return undefined;
  }
};

const isWrapper = (node: ts.Node) =>
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isNonNullExpression(node);

const isExtended = (node: ts.Node) =>
  ts.isExpressionWithTypeArguments(node.parent) && ts.isHeritageClause(node.parent.parent);

const SHORT_CIRCUITS = new Set([
  SK.AmpersandAmpersandToken,
  SK.BarBarToken,
  SK.QuestionQuestionToken,
  SK.AmpersandAmpersandEqualsToken,
  SK.BarBarEqualsToken,
  SK.QuestionQuestionEqualsToken,
]);

const isClockRead = (node: ts.Node) =>
  ts.isCallExpression(node)
    ? ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "now" &&
      ts.isIdentifier(node.expression.expression) &&
      (node.expression.expression.text === "Date" ||
        node.expression.expression.text === "performance")
    : ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Date" &&
      (node.arguments ?? []).length === 0;

const isLeaving = (node: ts.Node): boolean =>
  ts.isReturnStatement(node) ||
  ts.isThrowStatement(node) ||
  ts.isBreakOrContinueStatement(node) ||
  ts.isAwaitExpression(node) ||
  (!ts.isFunctionLike(node) && (forEachChild(node, isLeaving) ?? false));

const getChildren = (node: ts.Node) => {
  const children: ts.Node[] = [];
  forEachChild(node, (child) => {
    children.push(child);
  });
  return children;
};

const getAlwaysEvaluated = (node: ts.Node): readonly ts.Node[] => {
  if (ts.isFunctionLike(node) || ts.isClassLike(node)) return [];
  if (ts.isBlock(node)) {
    const last = node.statements.findIndex(isLeaving);
    return last === -1 ? node.statements : node.statements.slice(0, last + 1);
  }
  if (ts.isConditionalExpression(node)) return [node.condition];
  if (ts.isBinaryExpression(node) && SHORT_CIRCUITS.has(node.operatorToken.kind)) {
    return [node.left];
  }
  if (ts.isForStatement(node)) return node.initializer === undefined ? [] : [node.initializer];
  if (ts.isTryStatement(node)) return [node.tryBlock];
  return ts.isOptionalChain(node) ||
    ts.isIfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isSwitchStatement(node)
    ? [node.expression]
    : getChildren(node);
};

export const isAlwaysReadingClock = (node: ts.Node): boolean =>
  isClockRead(node) || getAlwaysEvaluated(node).some(isAlwaysReadingClock);

export const getLoweredBindings = (file: ts.SourceFile, chosen: ReadonlySet<string>) => {
  const imported = new Set<string>();
  const functions = new Set<string>();
  const patterns = new Set<string>();
  const kept = new Map<string, ts.Expression>();
  const classes = new Set<string>();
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
  const topNames = new Set(undeclared);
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
  const isKeptValue = (node: ts.Expression): boolean =>
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
      ? isKeptValue(node.expression)
      : ts.isObjectLiteralExpression(node)
        ? node.properties.every(
            (property) =>
              (ts.isMethodDeclaration(property) && !ts.isComputedPropertyName(property.name)) ||
              (ts.isPropertyAssignment(property) &&
                !ts.isComputedPropertyName(property.name) &&
                isKeptValue(property.initializer)) ||
              (ts.isShorthandPropertyAssignment(property) && bodies.has(property.name.text)),
          )
        : ts.isArrayLiteralExpression(node)
          ? node.elements.every(isKeptValue)
          : isFreezing(node)
            ? node.arguments.every(isKeptValue)
            : isFunction(node) ||
              ts.isLiteralExpression(node) ||
              ts.isPrefixUnaryExpression(node) ||
              node.kind === SK.TrueKeyword ||
              node.kind === SK.FalseKeyword ||
              node.kind === SK.NullKeyword ||
              (ts.isIdentifier(node) && bodies.has(node.text));
  const isObject = (node: ts.Expression) => {
    const literal = getLiteral(node);
    return (
      ts.isArrayLiteralExpression(literal) ||
      ts.isObjectLiteralExpression(literal) ||
      isFunction(literal) ||
      (ts.isIdentifier(literal) && bodies.has(literal.text))
    );
  };
  const getReferences = (area: ts.Node, name: string) => {
    const references: ts.Identifier[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && node.text === name && isReference(node)) references.push(node);
      forEachChild(node, visit);
    };
    visit(area);
    return references;
  };
  const getHolders = (node: ts.Node, values: ts.Expression[], visited: Set<ts.Node>): string[] => {
    const parent = node.parent;
    if (!values.some(isObject)) return [];
    if (
      isWrapper(parent) ||
      (ts.isConditionalExpression(parent) && parent.condition !== node) ||
      (ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind !== SK.EqualsToken &&
        PASSING_OPERATORS.has(parent.operatorToken.kind))
    ) {
      return getHolders(parent, values, visited);
    }
    if (ts.isBinaryExpression(parent)) {
      return parent.operatorToken.kind === SK.EqualsToken && parent.right === node
        ? [getRootName(parent.left) ?? ""]
        : [];
    }
    if (isAccess(parent)) {
      if (parent.expression !== node) return [];
      const name = ts.isPropertyAccessExpression(parent) ? parent.name.text : undefined;
      return !isCalled(parent)
        ? getHolders(
            parent,
            values.flatMap((value) => getMembers(value, name)),
            visited,
          )
        : TAKING_METHODS.has(name ?? "")
          ? getHolders(
              parent.parent,
              values.flatMap((value) => getMembers(value, undefined)),
              visited,
            )
          : [];
    }
    if (ts.isVariableDeclaration(parent)) {
      const list = parent.parent;
      if (!ts.isIdentifier(parent.name) || visited.has(parent)) return [];
      visited.add(parent);
      return ts.isSourceFile(list.parent.parent)
        ? [parent.name.text]
        : getReferences(list.parent.parent, parent.name.text).flatMap((reference) =>
            getHolders(reference, values, visited),
          );
    }
    return (
      ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent)
        ? values.some((value) => getMembers(value, undefined).some(isObject))
        : ts.isReturnStatement(parent) ||
          ts.isArrayLiteralExpression(parent) ||
          ts.isPropertyAssignment(parent) ||
          ts.isShorthandPropertyAssignment(parent) ||
          (ts.isParameter(parent) && parent.initializer === node) ||
          (ts.isArrowFunction(parent) && parent.body === node)
    )
      ? [""]
      : [];
  };
  const getChanged = (node: ts.Node): ts.Expression[] => {
    const changed: ts.Expression[] = [];
    const visit = (inner: ts.Node) => {
      if (
        (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)) &&
        (isWritten(inner) ||
          (isCalled(inner) &&
            ts.isPropertyAccessExpression(inner) &&
            LIST_CHANGES.has(inner.name.text)))
      ) {
        changed.push(inner.expression);
      }
      forEachChild(inner, visit);
    };
    visit(node);
    return changed;
  };
  const isNewValue = (name: string) => {
    const isOther = (node: ts.Node): boolean =>
      ((ts.isParameter(node) || ts.isBindingElement(node) || ts.isVariableDeclaration(node)) &&
        ts.isIdentifier(node.name) &&
        node.name.text === name &&
        (!ts.isVariableDeclaration(node) ||
          ts.isForOfStatement(node.parent.parent) ||
          (node.initializer !== undefined && !isNew(node.initializer)))) ||
      (ts.isBinaryExpression(node) &&
        ts.isIdentifier(node.left) &&
        node.left.text === name &&
        isWritten(node.left) &&
        !isNew(node.right)) ||
      (forEachChild(node, isOther) ?? false);
    return !isOther(file);
  };
  const isChangingAlias = () =>
    getChanged(file).some((changed) => {
      const base = getLiteral(changed);
      const root = getRootName(base);
      return base.kind === SK.ThisKeyword
        ? false
        : root === undefined || !(topNames.has(root) || ts.isIdentifier(base)) || !isNewValue(root);
    });
  const isMutated = (name: string) => getReferences(file, name).some(isChanged);
  const isHeld = (name: string, initializer: ts.Expression) => {
    const holders = getReferences(file, name).flatMap((reference) =>
      getHolders(reference, [initializer], new Set()),
    );
    return holders.length > 0 && ![name, ...holders].some(isMutated) && !isChangingAlias();
  };
  const isHoldingFunction = (node: ts.Node): boolean =>
    ts.isFunctionLike(node) ||
    isFreezing(node) ||
    (ts.isIdentifier(node) && isReference(node) && bodies.has(node.text)) ||
    (forEachChild(node, isHoldingFunction) ?? false);
  const isThrownClass = (statement: ts.Statement): statement is ts.ClassDeclaration =>
    ts.isClassDeclaration(statement) &&
    (statement.modifiers ?? []).every((modifier) => modifier.kind === SK.ExportKeyword) &&
    statement.members.every(isPlainMember);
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
    if (
      (ts.isExportDeclaration(statement) && statement.moduleSpecifier === undefined) ||
      (ts.isExportAssignment(statement) &&
        statement.isExportEquals !== true &&
        isKeptValue(statement.expression))
    ) {
      continue;
    }
    if (ts.isImportDeclaration(statement)) {
      if (statement.importClause?.isTypeOnly === true) continue;
      for (const name of getImportedNames(statement)) imported.add(name);
      continue;
    }
    if (isThrownClass(statement) && statement.name !== undefined) {
      classes.add(statement.name.text);
      continue;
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
      } else if (isConst && isPattern(declaration)) {
        patterns.add(name);
      } else if (
        isConst &&
        declaration.initializer !== undefined &&
        isKeptValue(declaration.initializer) &&
        isObject(declaration.initializer) &&
        !isChangingThis(declaration.initializer) &&
        (isHoldingFunction(declaration.initializer) || isHeld(name, declaration.initializer))
      ) {
        kept.set(name, declaration.initializer);
      } else {
        if (isGuarded) return undefined;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || TLA_WORDS.has(name)) return undefined;
        bindings.push({ name, initializer: declaration.initializer });
      }
    }
  }
  const held = new Set<string>();
  for (const [name, initializer] of kept) {
    if (isHeld(name, initializer)) held.add(name);
  }
  const isThrown = (node: ts.Identifier) =>
    (ts.isNewExpression(node.parent) || ts.isCallExpression(node.parent)) &&
    node.parent.expression === node &&
    ts.isThrowStatement(node.parent.parent);
  const isTestedClass = (node: ts.Identifier) =>
    ts.isBinaryExpression(node.parent) &&
    node.parent.operatorToken.kind === SK.InstanceOfKeyword &&
    node.parent.right === node;
  const isHeldHost = (node: ts.Identifier) =>
    HOST_NAMES.has(node.text) &&
    isReference(node) &&
    !isCalled(node) &&
    !(
      ts.isPropertyAccessExpression(node.parent) &&
      (node.text === "process" || isCalled(node.parent))
    );
  const isDrawn = (node: ts.Node): boolean =>
    !ts.isFunctionLike(node) &&
    ((ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Math" &&
      node.name.text === "random") ||
      (forEachChild(node, isDrawn) ?? false));
  if (bindings.some((binding) => binding.initializer && isDrawn(binding.initializer))) {
    return undefined;
  }
  const getKeptValues = (node: ts.Expression): ts.Expression[] => {
    if (ts.isIdentifier(node)) {
      return held.has(node.text) ? [] : [kept.get(node.text) ?? []].flat();
    }
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
      return getKeptValues(node.expression);
    }
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return [];
    const name = ts.isPropertyAccessExpression(node) ? node.name.text : undefined;
    return getKeptValues(node.expression).flatMap((value) => getMembers(value, name));
  };
  const isKeepingConstant = (node: ts.Node) =>
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === SK.EqualsToken &&
    bindings.some((binding) => binding.name === getRootName(node.left)) &&
    getKeptValues(node.right).some((value) => {
      const literal = getLiteral(value);
      return ts.isObjectLiteralExpression(literal) || ts.isArrayLiteralExpression(literal);
    });
  const isUsingHeap = (node: ts.Node): boolean =>
    !ts.isTypeNode(node) &&
    (node.kind === SK.AsyncKeyword ||
      (ts.isRegularExpressionLiteral(node) &&
        !isMatched(node) &&
        !(
          ts.isVariableDeclaration(node.parent) &&
          ts.isIdentifier(node.parent.name) &&
          patterns.has(node.parent.name.text)
        )) ||
      (ts.isIdentifier(node) && patterns.has(node.text) && isReference(node) && !isMatched(node)) ||
      (ts.isIdentifier(node) && isHeldHost(node)) ||
      (ts.isIdentifier(node) &&
        (HEAP_NAMES.has(node.text) || (classes.has(node.text) && isReference(node))) &&
        !isThrown(node) &&
        !isTestedClass(node) &&
        !isExtended(node)) ||
      (ts.isIdentifier(node) && kept.has(node.text) && isChanged(node)) ||
      isKeepingConstant(node) ||
      (ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        imported.has(node.expression.text) &&
        !isThrown(node.expression)) ||
      (forEachChild(node, isUsingHeap) ?? false));
  if (isUsingHeap(file)) return undefined;
  const isReading = (node: ts.Node): boolean =>
    !ts.isTypeNode(node) &&
    ((ts.isIdentifier(node) &&
      isReference(node) &&
      (chosen.has(node.text) ||
        ((functions.has(node.text) || imported.has(node.text)) && !isCalled(node)) ||
        (kept.has(node.text) && !held.has(node.text)))) ||
      ts.isClassLike(node) ||
      (forEachChild(node, isReading) ?? false));
  const names = new Set(bindings.map((binding) => binding.name));
  const primitives = new Set<string>();
  const flat = new Set<string>();
  const isFlatMember = (node: ts.Expression) =>
    (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
    ts.isIdentifier(node.expression) &&
    flat.has(node.expression.text);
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
            isFlatMember(node) ||
            (ts.isIdentifier(node) && (node.text === "undefined" || primitives.has(node.text)));
  const isFlat = (node: ts.Expression): boolean => {
    let current = node;
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current)
    )
      current = current.expression;
    return ts.isObjectLiteralExpression(current)
      ? current.properties.every(
          (property) => ts.isPropertyAssignment(property) && isPrimitive(property.initializer),
        )
      : ts.isArrayLiteralExpression(current) && current.elements.every(isPrimitive);
  };
  for (const binding of bindings) {
    if (binding.initializer === undefined || isPrimitive(binding.initializer)) {
      primitives.add(binding.name);
    } else if (isFlat(binding.initializer)) {
      flat.add(binding.name);
    }
  }
  const isSharingSpread = (node: ts.Expression) =>
    !(ts.isIdentifier(node) && flat.has(node.text)) && isSharing(node);
  const isSharing = (node: ts.Expression): boolean =>
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
      ? isSharing(node.expression)
      : ts.isConditionalExpression(node)
        ? isSharing(node.whenTrue) || isSharing(node.whenFalse)
        : ts.isBinaryExpression(node) && PASSING_OPERATORS.has(node.operatorToken.kind)
          ? isSharing(node.left) || isSharing(node.right)
          : ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
            ? !isFlatMember(node) &&
              !(
                ts.isPropertyAccessExpression(node) &&
                (node.name.text === "length" || node.name.text === "size")
              ) &&
              isSharing(node.expression)
            : ts.isArrayLiteralExpression(node)
              ? node.elements.some((element) =>
                  ts.isSpreadElement(element)
                    ? isSharingSpread(element.expression)
                    : isSharing(element),
                )
              : ts.isObjectLiteralExpression(node)
                ? node.properties.some((property) =>
                    ts.isPropertyAssignment(property)
                      ? isSharing(property.initializer)
                      : ts.isShorthandPropertyAssignment(property)
                        ? isSharing(property.name)
                        : ts.isSpreadAssignment(property) && isSharingSpread(property.expression),
                  )
                : ts.isCallExpression(node)
                  ? ts.isPropertyAccessExpression(node.expression) &&
                    ELEMENT_METHODS.has(node.expression.name.text) &&
                    isSharing(node.expression.expression)
                  : ts.isNewExpression(node)
                    ? (node.arguments ?? []).some(
                        (argument) => ts.isArrayLiteralExpression(argument) && isSharing(argument),
                      )
                    : ts.isIdentifier(node) && names.has(node.text) && !primitives.has(node.text);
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
  const isGenerator = (body: ts.Node) => {
    const node = ts.isVariableDeclaration(body) ? body.initializer : body;
    return (
      node !== undefined &&
      (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) &&
      node.asteriskToken !== undefined
    );
  };
  const made = new Set<ts.Node>();
  const isMakingFunctions = (node: ts.Node): boolean => {
    const body = ts.isIdentifier(node) && isCalled(node) ? bodies.get(node.text) : undefined;
    if (body !== undefined && !made.has(body)) {
      made.add(body);
      if (isGenerator(body) || isHoldingFunctions(body)) return true;
    }
    return forEachChild(node, isMakingFunctions) ?? false;
  };
  const isHoldingFunctions = (node: ts.Node): boolean =>
    ts.isClassLike(node) ||
    ((ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) &&
      isHeldOnHeap(node)) ||
    (ts.isReturnStatement(node) &&
      node.expression !== undefined &&
      isHeldOnHeap(node.expression)) ||
    (ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      ts.isArrowFunction(node.initializer) &&
      !ts.isBlock(node.initializer.body) &&
      isHeldOnHeap(node.initializer.body)) ||
    isMakingFunctions(node) ||
    (forEachChild(node, isHoldingFunctions) ?? false);
  return bindings.some(
    (binding) =>
      binding.initializer !== undefined &&
      (isReading(binding.initializer) ||
        isSharing(binding.initializer) ||
        isHeldOnHeap(binding.initializer) ||
        isMakingFunctions(binding.initializer) ||
        isAlwaysReadingClock(binding.initializer)),
  ) || bindings.length === 0
    ? undefined
    : { names: bindings.map((binding) => binding.name), kept: [...kept.keys()], held };
};
