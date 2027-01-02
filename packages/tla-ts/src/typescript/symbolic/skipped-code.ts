import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { isLocalsTypeNode } from "../spec/locals";
import type { MemberAccess } from "./builtin-uses";
import type { Heap } from "./heap";
import { getOrigin, isMakingPrimitive, isMaybeHost, isMaybeOwn, type Origin } from "./host-uses";
import {
  getBase,
  getGlobalEffect,
  getMemberEffect,
  isKnownSyntax,
  getHeldEffect,
  isReadingFunction,
  isWritingFunction,
  isMakerKey,
  isChangingMaker,
  isAddingFields,
  isReturningOther,
  type Effect,
} from "./known-effects";
import {
  getOutermostCast,
  isCalled,
  isCalledWithHolder,
  isConst,
  isDeclared,
  isPropertyName,
  isScheduling,
  isWritingName,
} from "./read-state";
import { isMovingName } from "./rewritten-names";
import { isSuspending } from "./written-only";
import {
  getChange,
  getFieldName,
  getKey,
  getMemberName,
  isAssigningAll,
  isChangingPrimitive,
  isCallingMethod,
  isFresh,
  isFreshValue,
  isHoldingChange,
  isHoldingGlobal,
  isHoldingMethod,
  isKnownObjectCall,
  isLengthened,
  isListingAll,
  isMemberAccess,
  isOnlyNamed,
  isOnlyReadByName,
  isStill,
  isStoringPrimitive,
  isTakingAnyField,
  NEW_NAME,
  type ObjectChange,
} from "./skipped-writes";
import {
  copyMembers,
  ANY_KEY,
  isFromCaller,
  isIncomplete,
  isOpaque,
  JsObject,
  listParts,
  PrivateName,
  type Binding,
  type JsValue,
  type Key,
  type MemberKey,
  type Property,
  type Stored,
} from "./values";

export interface RunningCode {
  node: ts.Node;
  receiver: JsValue;
  find: (name: string) => Binding | undefined;
}

/** A field that skipped code may have set, of an object that it leaves alone otherwise. */
export interface LostField {
  object: JsObject;
  name: string;
}

/** The fields that skipped code may have set, by their objects and names. */
export type LostFields = ReadonlyMap<JsObject, ReadonlyMap<string, LostField>>;

/** What code that the prover skips may change. */
export interface Reach {
  items: Set<Binding | JsObject>;
  fields: LostFields;
  /** The objects that the code may read, whether or not it changes them. */
  reached: ReadonlySet<JsObject>;
  /** The objects among them that the code may hold as a value of its own. */
  direct: ReadonlySet<JsObject>;
  /** The variables that functions which the skipped code makes may read later. */
  named: ReadonlySet<Binding>;
  /** Whether the code may store an object or a function somewhere, and not only primitive values. */
  isMovingObjects: boolean;
  /** Whether the code may hold one of JavaScript's own functions or objects as a value. */
  isHoldingBuiltins: boolean;
  /** Whether the code may make a function that writes into an object later. */
  isMakingWriters: boolean;
  isCallerReached: boolean;
  isReplacingBuiltins: boolean;
  /** The names of the fields that the code may set in JavaScript's own objects. */
  builtinKeys: ReadonlySet<string>;
  /** The names of the fields that the code may set in objects that the prover can't tell apart. */
  keysAnywhere: ReadonlySet<Key>;
  /** Whether the code may use something of the host that keeps state, such as an event target. */
  isHostReached: boolean;
  /** Whether the host may get an object of the program from the code. */
  isHandingOver: boolean;
  /** Whether the host may get an object or a function of the program from the code. */
  isHostHolding: boolean;
  /** Whether the host may get a function that gives it an object of the program. */
  isHostLending: boolean;
}

interface Reached {
  reach: Reach | undefined;
  isCallerReached: boolean;
}

interface ReachOptions {
  heap: Heap;
  code: RunningCode | undefined;
  held: readonly Stored[];
  earlier: Reach | undefined;
  /** Whether a reach counts only where the code neither replaces built-ins nor reaches the caller. */
  isStrict: boolean;
  getClass: (value: JsObject) => RunningCode | undefined;
}

interface StoredField {
  target: MemberAccess;
  value: ts.Expression;
}

interface Call {
  callee: JsObject;
  code: RunningCode;
  isInner: boolean;
}

interface ObjectPath {
  object: JsObject;
  holders: readonly LostField[];
}

type ObjectWrite = ObjectChange & { code: RunningCode };

interface NamedMethod {
  name: string;
  /** The fields that code names, or those that it sets. */
  uses: ReadonlySet<string>;
  read: () => void;
}

const NEW_TEXT_MAKERS = new Map([
  ["JSON", "stringify"],
  ["Object", "keys"],
]);

const PURE_GLOBALS = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Date",
  "Error",
  "Infinity",
  "Intl",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "RangeError",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "SyntaxError",
  "TypeError",
  "WeakMap",
  "WeakRef",
  "WeakSet",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "structuredClone",
  "undefined",
]);

const LINK_KEYS = ["constructor", "prototype"];

const UNSETTLING_NAMES = new Set([...LINK_KEYS, "__proto__"]);

const SHARED_NAMES = new Set(["Function", "arguments", "eval", "globalThis", "module", "require"]);

export const isVar = (node: ts.Identifier) => {
  if (ts.isFunctionDeclaration(node.parent)) {
    const outer = node.parent.parent;
    return !ts.isSourceFile(outer) && !ts.isFunctionLike(outer.parent);
  }
  const list = ts.findAncestor(node, ts.isVariableDeclarationList);
  return list !== undefined && (list.flags & ts.NodeFlags.BlockScoped) === 0;
};

const isTypeCode = (node: ts.Node) =>
  isLocalsTypeNode(node) ||
  ts.isTypeParameterDeclaration(node) ||
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node);

const isAssigned = (code: ts.Node, name: string): boolean =>
  (ts.isIdentifier(code) && code.text === name && isInTarget(code)) ||
  ts.forEachChild(code, (child) => isAssigned(child, name) || undefined) === true;

const isMemberName = (node: ts.Identifier) =>
  !ts.isShorthandPropertyAssignment(node.parent) &&
  (ts.isObjectLiteralElement(node.parent) || ts.isClassElement(node.parent)) &&
  node.parent.name === node;

const isInstanceThis = (node: ts.Node, code: ts.Node) => {
  const member = ts.findAncestor(node, (outer) => outer.parent === code);
  return (
    ts.isClassLike(code) &&
    member !== undefined &&
    ts.isClassElement(member) &&
    !ts.isClassStaticBlockDeclaration(member) &&
    (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static) === 0
  );
};

const isInMadeFunction = (node: ts.Node, code: ts.Node) => {
  const made = ts.findAncestor(
    node,
    (outer) => outer === code || ts.isFunctionLike(outer) || ts.isClassLike(outer),
  );
  return made !== code && !(ts.isClassLike(code) && made?.parent === code);
};

const isEndlessPromise = (node: ts.Identifier) => {
  const created = node.parent;
  const executor = ts.isNewExpression(created) ? created.arguments?.[0] : undefined;
  return (
    node.text === "Promise" &&
    executor !== undefined &&
    ts.isArrowFunction(executor) &&
    executor.parameters.length === 0 &&
    executor.modifiers === undefined &&
    ts.isExpressionStatement(created.parent)
  );
};

const isNameOf = (node: ts.Identifier, code: ts.Node) =>
  (ts.isFunctionLike(code) || ts.isClassLike(code)) && code.name === node;

const hasPrivateName = (object: JsObject, text: string) =>
  [...object.properties.keys()].some((key) => key instanceof PrivateName && key.text === text);

const isReadingFrame = (node: ts.Node, code: ts.Node) => {
  if (node.kind !== ts.SyntaxKind.SuperKeyword) {
    return node.kind === ts.SyntaxKind.ImportKeyword || ts.isMetaProperty(node);
  }
  const holder = ts.findAncestor(node, (outer) => outer === code || ts.isClassElement(outer));
  return holder === undefined || !ts.isClassElement(holder);
};

const getRootName = (node: ts.Expression): string => {
  let root = skipCasts(node);
  while (isMemberAccess(root)) root = skipCasts(root.expression);
  return ts.isIdentifier(root) ? root.text : "";
};

/** Checks that a run which skipped code leaves nothing unknown in the state, except in what is lost. */
export const requireKnownChanges = (heap: Heap) => {
  const changes = heap.getChanges();
  const isHostLost = heap.getReach()?.isHostReached === true;
  const pending: Stored[] = [];
  const addBinding = (binding: Binding) => {
    if (heap.isUnread(binding)) throw heap.createUnread();
    pending.push(binding.value);
  };
  const readNames = (node: ts.Node, find: RunningCode["find"]) => {
    const binding = ts.isIdentifier(node) && !isPropertyName(node) ? find(node.text) : undefined;
    if (binding !== undefined && !heap.isOld(binding)) addBinding(binding);
    ts.forEachChild(node, (child) => readNames(child, find));
  };
  for (const binding of changes.bindings.keys()) addBinding(binding);
  for (const object of changes.objects.keys()) {
    if (object.host !== undefined && isHostLost) continue;
    if (heap.isUnread(object)) throw heap.createUnread();
    pending.push(...listParts(object));
  }
  for (const binding of heap.listLostChanges()) {
    const value = heap.resolve(binding.value);
    if (value instanceof JsObject && !heap.isUnread(value)) throw heap.createUnread();
  }
  const seen = new Set<JsObject>();
  while (pending.length > 0) {
    const value = heap.resolve(pending.pop());
    if (!(value instanceof JsObject) || heap.isOld(value) || seen.has(value)) continue;
    if (value.host !== undefined && isHostLost) continue;
    if (heap.isUnread(value) || heap.hasUnreadFields(value)) throw heap.createUnread();
    seen.add(value);
    pending.push(...listParts(value), ...(value.listCaptured?.() ?? []));
    if (value.call === undefined) continue;
    if (value.listCaptured === undefined) throw heap.createUnread();
    if (value.code !== undefined && value.findBinding !== undefined) {
      readNames(value.code, value.findBinding);
    }
  }
};

const getStored = (node: ts.Node): StoredField | undefined => {
  if (!isMemberAccess(node)) return undefined;
  const target = getOutermostCast(node);
  const holder = target.parent;
  if (
    !isInTarget(target) ||
    ts.isPrefixUnaryExpression(holder) ||
    ts.isPostfixUnaryExpression(holder)
  ) {
    return undefined;
  }
  return {
    target: node,
    value: ts.isBinaryExpression(holder) && holder.left === target ? holder.right : node,
  };
};

/** Lists the variables and objects that code can reach, or gives undefined where the prover can't tell. */
export const listReached = (options: ReachOptions): Reached => {
  const heap = options.heap;
  const earlier = options.earlier;
  const items = new Set(earlier?.items);
  const fields = new Map(
    [...(earlier?.fields ?? [])].map((entry) => [entry[0], new Map(entry[1])]),
  );
  const setAnywhere = new Set<string>();
  const builtinKeys = new Set<string>();
  const reached = new Set<JsObject>();
  const named = new Set(earlier?.named);
  const direct = new Set<JsObject>();
  const pending: Stored[] = [...options.held];
  const links: Stored[] = [];
  const writes: ObjectWrite[] = [];
  const called = new Set<JsObject>();
  const calls: Call[] = [];
  const owners = new Map<RunningCode, JsObject>();
  const runLater = new Set<JsObject>();
  const readCallee = new Set<JsObject>();
  const mentioned = new Set<string>();
  let isMovingWithSet = false;
  const assigned = new Set<string>();
  let methods: NamedMethod[] = [];
  const holders: LostField[] = [];
  let isListed = !heap.isEveryObjectShared();
  let isCallerReached = earlier?.isCallerReached === true;
  let isReplacingBuiltins = false;
  let isHoldingBuiltins = false;
  let isListingValues = false;
  let isMovingObjects = earlier?.isMovingObjects === true || options.held.length > 0;
  let isAssigningFields = false;
  let isEverythingWritten = false;
  let isHoldingChanges = false;
  let isHiddenWriting = false;
  let isNamingMaker = false;
  let isMakingInstances = false;
  let isMakingOthers = false;
  let isSettingFields = false;
  const bases = new Set<Binding>();
  let isMeetingEarlier = false;
  let isHostReached = earlier?.isHostReached === true;
  let isHandingOver = earlier?.isHandingOver === true;
  let isHostHolding = earlier?.isHostHolding === true;
  const isAlreadyLending = earlier?.isHostLending === true;
  let isHostLending = isAlreadyLending;
  let isGivingObject = false;
  let isFillingObject = false;
  let isHostKept = isHandingOver;
  let isScheduled = false;
  let isUnstable = false;

  const getFunctionCode = (value: JsObject): RunningCode | undefined =>
    value.code === undefined || value.findBinding === undefined
      ? undefined
      : { node: value.code, receiver: undefined, find: value.findBinding };

  const isHostMade = (value: JsObject) =>
    value.call === undefined &&
    value.proxy === undefined &&
    value.prototype !== null &&
    heap.isBuiltin(value.prototype) &&
    !heap.isIntrinsic(value.prototype) &&
    listParts(value).every(
      (part) => part === value.prototype || !(heap.resolve(part) instanceof JsObject),
    );

  const isIterator = (value: JsObject) =>
    isHostMade(value) && value.prototype?.properties.has("next") === true;

  const isHostValue = (value: JsValue) =>
    value instanceof JsObject &&
    !heap.isIntrinsic(value) &&
    (heap.isBuiltin(value) || value.host !== undefined || isHostMade(value));

  const isHostChanging = () => isHostKept || (isHostReached && isHandingOver);

  const findOrigin =
    (code: RunningCode) =>
    (name: ts.Identifier): Origin | "skipped" => {
      const binding = code.find(name.text);
      if (binding === undefined) {
        if (!PURE_GLOBALS.has(name.text)) return "host";
        const key = isMemberAccess(name.parent) ? getKey(name.parent) : "";
        return key === undefined || heap.isRewritten(key) ? "unknown" : "plain";
      }
      const value = heap.resolve(binding.value);
      if (heap.isFromSkipped(value)) return "skipped";
      if (isHostValue(value)) return "host";
      if (value instanceof JsObject) return getFunctionCode(value) ? "function" : "unknown";
      return !isOpaque(value) && isSettled(name.text, code) ? "plain" : "unknown";
    };

  const isSettled = (name: string, code: RunningCode) =>
    code.find(name)?.kind === "constant" || !heap.isRewritten(name);

  const isMakingText = (node: ts.Expression, code: RunningCode) => {
    if (!ts.isCallExpression(node)) return false;
    const callee = skipCasts(node.expression);
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const holder = callee.expression;
    return (
      ts.isIdentifier(holder) &&
      NEW_TEXT_MAKERS.get(holder.text) === callee.name.text &&
      isGlobal(code)(holder)
    );
  };

  const isPrimitiveRead = (code: RunningCode) => (node: ts.Expression) => {
    const key = getKey(node);
    const path = isMemberAccess(node) ? findPath(code, skipCasts(node.expression)) : undefined;
    const property = key === undefined ? undefined : path?.object.properties.get(key);
    if (path === undefined || key === undefined || property?.kind !== "data") {
      return isMakingPrimitive(node) || isMakingText(node, code);
    }
    const value = heap.resolve(property.value);
    const isFixed =
      isPlainObject(path.object) &&
      isSettled(getRootName(node), code) &&
      [key, ...path.holders.map((holder) => holder.name)].every((name) => !heap.isRewritten(name));
    return isFixed && !isOpaque(value) && !(value instanceof JsObject);
  };

  const getHostOrigin = (node: ts.Expression, code: RunningCode) =>
    getOrigin(
      node,
      code.node,
      heap.listDeclared,
      findOrigin(code),
      isPrimitiveRead(code),
      isAlreadyLending,
    );

  const isPureGlobal = (node: ts.Expression, code: RunningCode) =>
    ts.isIdentifier(node) && PURE_GLOBALS.has(node.text) && isGlobal(code)(node);

  const isReadingOnly = (callee: ts.Expression, code: RunningCode) => {
    const node = skipCasts(callee);
    if (!isMemberAccess(node)) return isPureGlobal(node, code);
    const key = getKey(node);
    return (
      key !== undefined && !isMovingName(key) && isPureGlobal(skipCasts(node.expression), code)
    );
  };

  const isMovingFields = () =>
    isMovingWithSet ||
    [...mentioned].some((name) => name !== "set" && isMovingName(name)) ||
    (isHoldingBuiltins && mentioned.has("set"));

  const isOwnHost = (node: ts.Expression, code: RunningCode): boolean => {
    let root = skipCasts(node);
    while (isMemberAccess(root)) {
      const key = getKey(root);
      const holder = skipCasts(root.expression);
      const binding = ts.isIdentifier(holder) ? code.find(holder.text) : undefined;
      const value = binding && heap.resolve(binding.value);
      const isKept =
        key !== undefined &&
        !(value instanceof JsObject && value.properties.has(key)) &&
        !isMovingFields();
      if (!isKept) return false;
      root = holder;
    }
    if (!ts.isIdentifier(root)) return false;
    const binding =
      heap.listDeclared(code.node, root.text).length > 0 ? undefined : code.find(root.text);
    const value = binding && heap.resolve(binding.value);
    if (value instanceof JsObject) return isHostMade(value);
    const isSkipped = value !== undefined && heap.isFromSkipped(value);
    const declared = heap.listDeclared(isSkipped ? root.getSourceFile() : code.node, root.text);
    const declaration = declared[0]?.parent;
    const made =
      declared.length === 1 && ts.isVariableDeclaration(declaration) && isConst(declaration)
        ? declaration.initializer
        : undefined;
    return (
      made !== undefined &&
      ts.isNewExpression(made) &&
      ts.isIdentifier(made.expression) &&
      isGlobal(code)(made.expression) &&
      getHostOrigin(made, code) === "host"
    );
  };

  const listGiven = (node: ts.Node, code: RunningCode): readonly ts.Expression[] => {
    if (ts.isTaggedTemplateExpression(node)) {
      return getHostOrigin(node.tag, code) === "function" ? [] : [node.template];
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const isOwnCallee =
        isReadingOnly(node.expression, code) || getHostOrigin(node.expression, code) === "function";
      return isOwnCallee ? [] : (node.arguments ?? []);
    }
    const stored = getStored(node);
    return stored === undefined || getHostOrigin(stored.target, code) === "unknown"
      ? []
      : [stored.value];
  };

  const isFilling = (node: ts.Node, code: RunningCode) => {
    const stored = getStored(node);
    if (stored === undefined || getHostOrigin(stored.target, code) !== "unknown") return false;
    const holder = skipCasts(stored.target.expression);
    const isOuter =
      ts.isIdentifier(holder) &&
      heap.listDeclared(code.node, holder.text).length === 0 &&
      isSettled(holder.text, code);
    return !isOuter && getHostOrigin(stored.value, code) !== "plain";
  };

  const isLendingTo = (node: ts.Node, code: RunningCode) => {
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return false;
    const given = node.arguments ?? [];
    return (
      given.some((value) => getHostOrigin(value, code) === "function") &&
      isMaybeHost(getHostOrigin(node.expression, code)) &&
      getHostOrigin(node, code) === "either"
    );
  };

  const readGiven = (node: ts.Node, code: RunningCode) => {
    isHostLending ||= isLendingTo(node, code);
    for (const value of listGiven(node, code)) {
      const origin = value === node ? "unknown" : getHostOrigin(value, code);
      isHandingOver ||= isMaybeOwn(origin);
      isHostHolding ||= origin === "function";
      isGivingObject ||= origin === "plain" && !isMakingPrimitive(value);
    }
    isFillingObject ||= isFilling(node, code);
    isHandingOver ||= isGivingObject && isFillingObject;
    isHostHolding ||= isHandingOver;
  };

  const getCalled = (node: ts.Identifier, binding: Binding) => {
    const access = node.parent;
    const key = isMemberAccess(access) && access.expression === node ? getKey(access) : undefined;
    const isByMethod = key === "call" || key === "apply";
    const callee = isByMethod ? access : node;
    if (!ts.isCallExpression(callee.parent) || callee.parent.expression !== callee) {
      return undefined;
    }
    const value = heap.resolve(binding.value);
    return value instanceof JsObject &&
      value.proxy === undefined &&
      !(
        isByMethod &&
        (value.properties.has(key) ||
          value.prototype === null ||
          !heap.isIntrinsic(value.prototype))
      ) &&
      getFunctionCode(value) !== undefined
      ? value
      : undefined;
  };

  const isPrimitiveName = (code: RunningCode) => (name: ts.Identifier) => {
    const binding =
      heap.listDeclared(code.node, name.text).length > 0 ? undefined : code.find(name.text);
    const value = binding && heap.resolve(binding.value);
    return binding !== undefined && !(value instanceof JsObject) && !isOpaque(value);
  };

  const meet = (item: Binding | JsObject) => {
    isMeetingEarlier ||=
      earlier?.isMovingObjects === true &&
      (earlier.items.has(item) || (item instanceof JsObject && earlier.fields.has(item)));
  };

  const isMakingOther = (value: JsObject): boolean => {
    let maker: JsObject | null = value;
    while (maker !== null && !heap.isBuiltin(maker)) {
      const code = getFunctionCode(maker) ?? options.getClass(maker);
      if (code === undefined || maker.proxy !== undefined || isReturningOther(code.node)) {
        return true;
      }
      if (!ts.isClassLike(code.node) || getBase(code.node) === undefined) return false;
      maker = maker.prototype;
    }
    return maker === null;
  };

  const isInnerMakingOther = (node: ts.ClassLikeDeclaration, code: RunningCode) => {
    const seen = new Set<ts.Node>();
    let maker = node;
    while (!seen.has(maker)) {
      seen.add(maker);
      if (isReturningOther(maker)) return true;
      const base = getBase(maker);
      if (base === undefined) return false;
      if (!ts.isIdentifier(base)) return true;
      const declared = heap.listDeclared(code.node, base.text);
      if (declared.length === 0) {
        const binding = code.find(base.text);
        if (binding !== undefined) bases.add(binding);
        const value = binding && heap.resolve(binding.value);
        return binding !== undefined && !(value instanceof JsObject && !isMakingOther(value));
      }
      const inner = declared[0].parent;
      if (declared.length > 1 || !ts.isClassLike(inner) || isAssigned(code.node, base.text)) {
        return true;
      }
      maker = inner;
    }
    return true;
  };

  const readMaker = (node: ts.ClassLikeDeclaration, isOther: boolean) => {
    if (getBase(node) === undefined) return;
    isMakingInstances = true;
    isSettingFields ||= isAddingFields(node);
    isMakingOthers ||= isOther;
    isHiddenWriting ||= isOther && isAddingFields(node);
  };

  const isOwnMaker = (value: JsObject) => {
    let holder: JsObject | null = value;
    while (holder !== null && !heap.isBuiltin(holder)) {
      const property = holder.properties.get("constructor");
      if (property !== undefined) {
        const maker = property.kind === "data" ? heap.resolve(property.value) : undefined;
        return maker instanceof JsObject && !isMakingOther(maker);
      }
      holder = holder.prototype;
    }
    return (
      holder === heap.getPrototype(value.className === "Array" ? "Array" : "RegExp") &&
      (value.className === "Array" || value.pattern !== undefined)
    );
  };

  const isLendingMaker = (value: JsObject) => {
    const property = value.properties.get("constructor");
    if (property === undefined) return false;
    const maker = property.kind === "data" ? heap.resolve(property.value) : undefined;
    const prototype = maker instanceof JsObject ? maker.properties.get("prototype") : undefined;
    return prototype?.kind !== "data" || heap.resolve(prototype.value) !== value;
  };

  const isPattern = (value: JsObject) => {
    let holder: JsObject | null = value;
    while (holder !== null && !heap.isBuiltin(holder)) holder = holder.prototype;
    return holder === heap.getPrototype("RegExp");
  };

  const addEffect = (effect: Effect) => {
    isHiddenWriting ||= effect === "unknown";
    isNamingMaker ||= effect === "making";
  };

  const addHeldEffect = (value: JsValue) => {
    if (!(value instanceof JsObject)) return;
    const property = value.properties.get("name");
    const name = property?.kind === "data" ? heap.resolve(property.value) : undefined;
    addEffect(getHeldEffect(name));
    const isOwnWriter =
      value.call !== undefined &&
      value.host === undefined &&
      heap.isBuiltin(value) &&
      !isReadingFunction(name);
    isHiddenWriting ||=
      isOwnWriter || (typeof value.host === "function" && isWritingFunction(value.host.name));
  };

  const isPrimitivePart = (node: ts.Expression): boolean => {
    let current = node;
    while (!isMakingPrimitive(current)) {
      const parent = current.parent;
      const isRead =
        isMemberAccess(parent) &&
        parent.expression === current &&
        !isInTarget(parent) &&
        !ts.isDeleteExpression(parent.parent);
      if (!isRead) return false;
      current = parent;
    }
    return true;
  };

  const readFields = (node: ts.Expression, written: Stored): Stored => {
    let current = node;
    let stored = written;
    for (;;) {
      const parent = current.parent;
      const key = getKey(parent);
      if (
        key === undefined ||
        !isMemberAccess(parent) ||
        parent.expression !== current ||
        isInTarget(parent) ||
        ts.isDeleteExpression(parent.parent) ||
        isCalledWithHolder(getOutermostCast(parent))
      ) {
        return stored;
      }
      const value = heap.resolve(stored);
      if (value instanceof JsObject) meet(value);
      if (value instanceof JsObject && isIncomplete(value) && isPrimitivePart(parent)) {
        return undefined;
      }
      const property = value instanceof JsObject ? value.properties.get(key) : undefined;
      const isHeld =
        value instanceof JsObject &&
        value.proxy === undefined &&
        value.host === undefined &&
        property?.kind === "data" &&
        ((value.term === undefined && !isFromCaller(value)) ||
          !(heap.resolve(property.value) instanceof JsObject));
      if (!isHeld) return stored;
      current = parent;
      stored = property.value;
    }
  };

  const isStaticField = (node: ts.Node) =>
    ts.isPropertyDeclaration(node) &&
    (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static) !== 0;

  const isRefused = () => options.isStrict && (!isListed || isReplacingBuiltins || isCallerReached);

  const readCode = (code: RunningCode) => {
    const visit = (node: ts.Node) => {
      if (isRefused() || isTypeCode(node)) return;
      if (!isKnownSyntax(node)) isListed = false;
      isScheduled ||= ts.isFunctionLike(node) && isSuspending(node);
      readGiven(node, code);
      const isRunNow = code === options.code && isStaticField(node);
      const member = node.parent === code.node && !isRunNow ? getMemberName(node) : undefined;
      if (member !== undefined) {
        methods.push({
          name: member,
          uses: ts.isSetAccessor(node) ? assigned : mentioned,
          read: () => ts.forEachChild(node, visit),
        });
        return;
      }
      if (isReadingFrame(node, code.node)) isListed = false;
      const field = getFieldName(node);
      if (field !== undefined) {
        mentioned.add(field);
        isMovingWithSet ||=
          field === "set" &&
          isMemberAccess(node) &&
          ts.isIdentifier(skipCasts(node.expression)) &&
          skipCasts(node.expression).getText() === "Reflect";
        isReplacingBuiltins ||= isWritingName(field) && !isCallingMethod(node);
      }
      isMakingOthers ||= isChangingMaker(node);
      const holder = isMemberAccess(node) ? getHostOrigin(node.expression, code) : "plain";
      isHostReached ||= isMaybeHost(holder);
      const isOfHost = isMaybeHost(holder) && !isMaybeOwn(holder);
      if (!isOfHost && !isArrayMaker(node, code)) addEffect(getMemberEffect(node));
      if (ts.isClassLike(node) && node !== code.node) {
        readMaker(node, isInnerMakingOther(node, code));
      }
      isListingValues ||= isListingAll(node);
      if (node.kind === ts.SyntaxKind.ThisKeyword && !isInstanceThis(node, code.node)) {
        pending.push(code.receiver);
      }
      if (ts.isIdentifier(node) && !isPropertyName(node) && !isNameOf(node, code.node)) {
        if (SHARED_NAMES.has(node.text)) isListed = false;
        const binding = code.find(node.text);
        if (
          binding === undefined &&
          !isMemberName(node) &&
          heap.listDeclared(code.node, node.text).length === 0
        ) {
          const isRunningLater = isScheduling(node) || isEndlessPromise(node);
          const isHostName = !PURE_GLOBALS.has(node.text) && !isRunningLater;
          isHostReached ||= isHostName;
          isScheduled ||= isScheduling(node);
          isReplacingBuiltins ||=
            isInTarget(node) || (isWritingName(node.text) && !isKnownObjectCall(node));
          isHoldingBuiltins ||= !isHostName && isHoldingGlobal(node);
          if (!isRunningLater && !isHostName) addEffect(getGlobalEffect(node));
        }
        if (binding !== undefined) {
          meet(binding);
          if (code !== options.code || isInMadeFunction(node, code.node)) named.add(binding);
          const callee = getCalled(node, binding);
          const origin = callee === undefined ? getHostOrigin(node, code) : "function";
          isHostReached ||= isMaybeHost(origin);
          if (callee !== undefined) {
            called.add(callee);
            calls.push({ callee, code, isInner: isInMadeFunction(node, code.node) });
          } else if (isMaybeHost(origin) && !isMaybeOwn(origin)) {
            const held = heap.resolve(binding.value);
            addHeldEffect(held);
            if (held instanceof JsObject && isIterator(held)) pending.push(held);
          } else if (ts.isNewExpression(node.parent) && node.parent.expression === node) {
            links.push(binding.value);
          } else pending.push(readFields(node, binding.value));
          if (isInTarget(node) || (isDeclared(node) && isVar(node))) {
            items.add(binding);
            isMovingObjects ||= !isStoringPrimitive(node, isPrimitiveName(code));
          }
        }
      }
      const change = getChange(node);
      if (change !== undefined) writes.push({ code, ...change });
      isMovingObjects ||=
        change !== undefined && !isChangingPrimitive(node, change, isPrimitiveName(code));
      if (change?.kind === "field") assigned.add(change.key);
      isAssigningFields ||= isAssigningAll(node);
      isReplacingBuiltins ||= isTakingAnyField(node);
      const isMaking =
        node.kind === ts.SyntaxKind.SuperKeyword ||
        (ts.isNewExpression(node) &&
          !(
            ts.isIdentifier(node.expression) &&
            code.find(node.expression.text) === undefined &&
            heap.listDeclared(code.node, node.expression.text).length === 0
          ));
      if (isMaking) mentioned.add(NEW_NAME);
      isHoldingChanges ||= isHoldingChange(node);
      isHoldingBuiltins ||= isHoldingMethod(node);
      ts.forEachChild(node, visit);
    };
    visit(code.node);
  };

  const isListedObject = (value: JsObject) =>
    value.term === undefined &&
    !value.isCopy &&
    (value.typed !== undefined ||
      value.bytes !== undefined ||
      value.prototype === null ||
      heap.isIntrinsic(value.prototype) ||
      !(heap.isBuiltin(value.prototype) || value.prototype.host !== undefined)) &&
    (value.call === undefined ||
      value.opened !== undefined ||
      value.code !== undefined ||
      value.boundTarget !== undefined ||
      value.proxy !== undefined ||
      options.getClass(value) !== undefined);

  const readCaptured = (value: JsObject) => {
    const captured = value.listCaptured?.() ?? [];
    if (value.code !== undefined || options.getClass(value) === undefined) {
      const isArrow = value.code === undefined || ts.isArrowFunction(value.code);
      (isArrow ? pending : links).push(...captured);
      return;
    }
    for (const part of captured) {
      const code = part instanceof JsObject ? part.code : undefined;
      const name = code && getMemberName(code);
      if (name === undefined) links.push(part);
      else methods.push({ name, uses: mentioned, read: () => links.push(part) });
    }
  };

  const readField = (key: MemberKey, property: Property) => {
    const name = key instanceof PrivateName ? key.text : key;
    if (typeof name !== "string") return false;
    if (property.kind === "data") {
      const value = heap.resolve(property.value);
      if (!isOnlyNamed(name) || !(value instanceof JsObject)) return false;
      if (getFunctionCode(value) === undefined) return false;
      methods.push({ name, uses: mentioned, read: () => pending.push(value) });
      return true;
    }
    if (!isOnlyReadByName(name)) return false;
    methods.push({ name, uses: assigned, read: () => pending.push(property.set) });
    if (property.isEnumerable) pending.push(property.get);
    else methods.push({ name, uses: mentioned, read: () => pending.push(property.get) });
    return true;
  };

  const readObject = (value: JsObject) => {
    if (!isListedObject(value)) isListed = false;
    isMakingOthers ||=
      value.proxy !== undefined ||
      value.properties.has(Symbol.species) ||
      isLendingMaker(value) ||
      ((value.className === "Array" || isPattern(value)) && !isOwnMaker(value));
    reached.add(value);
    isListingValues ||= value.properties.has("exec");
    isCallerReached ||=
      value.base !== undefined || value.unknownKeys !== undefined || isFromCaller(value);
    const properties = copyMembers(value.properties);
    for (const key of LINK_KEYS) {
      const property = properties.get(key);
      if (property?.kind !== "data" || (key === "prototype" && value.call === undefined)) continue;
      links.push(property.value);
      properties.delete(key);
    }
    links.push(value.prototype);
    for (const [key, property] of properties) {
      if (readField(key, property)) properties.delete(key);
    }
    pending.push(
      ...listParts({
        properties,
        entries: value.entries,
        prototype: null,
        proxy: value.proxy,
        typed: value.typed,
        bytes: value.bytes,
      }),
    );
    readCaptured(value);
    for (const binding of value.mapped?.values() ?? []) {
      items.add(binding);
      pending.push(binding.value);
    }
    const code = getFunctionCode(value) ?? options.getClass(value);
    if (code === undefined) return;
    if (ts.isClassLike(code.node)) readMaker(code.node, isMakingOther(value));
    readCode(code);
  };

  const isArrayMaker = (node: ts.Node, code: RunningCode) =>
    isMemberAccess(node) &&
    isCalled(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "Array" &&
    code.find("Array") === undefined &&
    heap.listDeclared(code.node, "Array").length === 0;

  const isGlobal = (code: RunningCode) => (name: ts.Identifier) =>
    code.find(name.text) === undefined && heap.listDeclared(code.node, name.text).length === 0;

  const findPath = (code: RunningCode, node: ts.Expression): ObjectPath | undefined => {
    if (ts.isIdentifier(node)) {
      const binding = code.find(node.text);
      const value = binding && heap.resolve(binding.value);
      return binding !== undefined &&
        !items.has(binding) &&
        heap.listDeclared(code.node, binding.name).length === 0 &&
        value instanceof JsObject
        ? { object: value, holders: [] }
        : undefined;
    }
    const key = getKey(node);
    if (key === undefined || !isMemberAccess(node)) return undefined;
    const path = findPath(code, skipCasts(node.expression));
    const property = path?.object.properties.get(key);
    const value = property?.kind === "data" ? heap.resolve(property.value) : undefined;
    return path !== undefined && value instanceof JsObject
      ? { object: value, holders: [...path.holders, { object: path.object, name: key }] }
      : undefined;
  };

  const isPlainObject = (object: JsObject) =>
    !heap.isBuiltin(object) && object.host === undefined && object.proxy === undefined;

  const findWritten = (write: ObjectWrite) => {
    const path = findPath(write.code, write.root);
    return path !== undefined &&
      isPlainObject(path.object) &&
      path.holders.every(
        (holder) => isPlainObject(holder.object) && !isFromCaller(holder.object),
      ) &&
      (!isFromCaller(path.object) ||
        (write.kind === "field" && path.object.properties.has(write.key)))
      ? path
      : undefined;
  };

  const isLaterCode = (code: RunningCode) => {
    const owner = owners.get(code);
    return code !== options.code && (owner === undefined || runLater.has(owner));
  };

  const findRunLater = () => {
    for (let count = -1; count < runLater.size;) {
      count = runLater.size;
      for (const call of calls) {
        const code = call.callee.code;
        const isPausing = code !== undefined && ts.isFunctionLike(code) && isSuspending(code);
        if (isPausing || call.isInner || isLaterCode(call.code)) runLater.add(call.callee);
      }
    }
  };

  const isRunLater = (write: ObjectWrite) =>
    (isHostReached || isHostKept || isScheduled) &&
    (isLaterCode(write.code) || isInMadeFunction(write.root, write.code.node));

  const isMovable = (write: ObjectWrite, path: ObjectPath) =>
    !isSettled(getRootName(write.root), write.code) ||
    path.holders.some((holder) => heap.isRewritten(holder.name));

  const writeAnywhere = (write: ObjectWrite) => {
    const isFoundOutside = isHoldingBuiltins || isHostReached || isHostKept || isCallerReached;
    if (write.kind === "field") setAnywhere.add(write.key);
    else isEverythingWritten = true;
    if (isFoundOutside && write.kind === "field" && !UNSETTLING_NAMES.has(write.key)) {
      builtinKeys.add(write.key);
    } else isReplacingBuiltins ||= isFoundOutside && write.kind !== "method";
    isUnstable ||= isRunLater(write);
  };

  const setField = (object: JsObject, name: string) => {
    if (
      isLengthened(name) ||
      !isPlainObject(object) ||
      object.typed !== undefined ||
      object.mapped !== undefined
    ) {
      items.add(object);
      return;
    }
    const known = fields.get(object);
    if (known === undefined) fields.set(object, new Map([[name, { object, name }]]));
    else if (!known.has(name)) known.set(name, { object, name });
  };

  const isWritingBuiltin = (write: ObjectWrite) => {
    const object = findPath(write.code, write.root)?.object;
    return object !== undefined && heap.isBuiltin(object);
  };

  const isAddingToHost = (write: ObjectWrite) => {
    const root = skipCasts(write.root);
    if (write.kind !== "field" || !ts.isIdentifier(root) || !isGlobal(write.code)(root)) {
      return false;
    }
    const host: unknown = Reflect.get(globalThis, root.text);
    return (
      host !== globalThis &&
      ((typeof host === "object" && host !== null) || typeof host === "function") &&
      !(write.key in host)
    );
  };

  const applyWrite = (write: ObjectWrite) => {
    if (isAddingToHost(write) || (!isHandingOver && isOwnHost(write.root, write.code))) return;
    const isOwnGlobal = isGlobal(write.code);
    if (
      isFreshValue(write.root, isOwnGlobal) ||
      (ts.isIdentifier(write.root) && isFresh(write.code.node, write.root, isOwnGlobal))
    ) {
      return;
    }
    const written = findWritten(write);
    if (written !== undefined) {
      isUnstable ||= isRunLater(write) && isMovable(write, written);
      if (write.kind === "field") setField(written.object, write.key);
      else items.add(written.object);
      holders.push(...written.holders);
      return;
    }
    if (write.kind === "field" && write.key.startsWith("#")) {
      for (const object of reached) {
        if (hasPrivateName(object, write.key)) setField(object, write.key);
      }
      return;
    }
    writeAnywhere(write);
  };

  const readPending = () => {
    while (pending.length + links.length > 0 && !isRefused()) {
      const isDirect = pending.length > 0;
      const value = heap.resolve(isDirect ? pending.pop() : links.pop());
      isMakingOthers ||= isMakerKey(value);
      if (heap.isFromSkipped(value)) isMeetingEarlier = true;
      else isCallerReached ||= isOpaque(value);
      if (!(value instanceof JsObject)) continue;
      if (heap.isIntrinsic(value)) {
        isHoldingBuiltins ||= isDirect;
        continue;
      }
      if (isDirect) direct.add(value);
      if (reached.has(value)) continue;
      meet(value);
      if (heap.isBuiltin(value) || value.host !== undefined) {
        isHostKept = true;
        if (isDirect) addHeldEffect(value);
      } else if (isIterator(value)) {
        reached.add(value);
        items.add(value);
        pending.push(...(value.listCaptured?.() ?? []));
      } else readObject(value);
    }
  };
  const readCallees = () => {
    readPending();
    for (const callee of called) {
      if (readCallee.has(callee)) continue;
      readCallee.add(callee);
      meet(callee);
      readCaptured(callee);
      const code = getFunctionCode(callee);
      if (code !== undefined) {
        owners.set(code, callee);
        readCode(code);
      }
      readPending();
    }
  };
  const isMakingOdd = () => isMakingOthers || [...bases].some((base) => items.has(base));

  const isWritingHidden = () =>
    isHiddenWriting || isHostChanging() || ((isNamingMaker || isSettingFields) && isMakingOdd());

  const isRunning = (method: NamedMethod) =>
    options.held.length > 0 ||
    (method.name === NEW_NAME && isNamingMaker && (isMakingInstances || isMakingOdd())) ||
    isWritingHidden() ||
    method.uses.has(method.name) ||
    (method.uses === assigned && isAssigningFields) ||
    isMeetingEarlier ||
    isListingValues ||
    isHoldingBuiltins ||
    isReplacingBuiltins ||
    isHostChanging() ||
    isCallerReached;

  const readMethods = () => {
    readCallees();
    while (methods.some(isRunning)) {
      const running = methods.filter(isRunning);
      methods = methods.filter((method) => !running.includes(method));
      for (const method of running) method.read();
      readCallees();
    }
  };
  if (options.code !== undefined) readCode(options.code);
  readMethods();
  if (isRefused()) return { reach: undefined, isCallerReached };
  if (isHostReached && heap.hasSubscribed()) {
    for (const listener of heap.channelFunctions.values()) {
      const isInline = listener.code !== undefined && ts.isCallExpression(listener.code.parent);
      if (isInline) {
        called.add(listener);
        runLater.add(listener);
      } else pending.push(listener);
    }
    readMethods();
  }
  if (isMeetingEarlier && earlier !== undefined) isEverythingWritten ||= earlier.isMakingWriters;
  isMeetingEarlier ||=
    isHostReached &&
    earlier?.isHostHolding === true &&
    (earlier.isMovingObjects || isMovingObjects || writes.length > 0);
  if (isMeetingEarlier && earlier !== undefined) {
    isEverythingWritten ||= earlier.isMakingWriters && (earlier.isMovingObjects || isMovingObjects);
    isHoldingBuiltins ||= earlier.isHoldingBuiltins;
    for (const item of [...earlier.items, ...earlier.reached, ...earlier.named]) {
      if (!(item instanceof JsObject)) pending.push(item.value);
      else if (earlier.direct.has(item)) pending.push(item);
      else links.push(item);
    }
    readMethods();
  }
  if (isCallerReached) {
    pending.push(...heap.listOutside());
    readMethods();
  }
  const isEverythingReached = isCallerReached && (heap.isLent() || heap.hasSubscribed());
  if (!isListed || isEverythingReached) return { reach: undefined, isCallerReached };
  const isHidden = isWritingHidden();
  isEverythingWritten ||= isHoldingChanges || isHidden;
  isReplacingBuiltins ||= writes.some(isWritingBuiltin) || (isHidden && isHoldingBuiltins);
  findRunLater();
  for (const write of writes) applyWrite(write);
  const isMoved = holders.some(
    (holder) =>
      items.has(holder.object) ||
      fields.get(holder.object)?.has(holder.name) === true ||
      setAnywhere.has(holder.name),
  );
  if (isMoved || (isEverythingWritten && holders.length > 0)) {
    for (const write of writes) writeAnywhere(write);
  }
  if (isUnstable) return { reach: undefined, isCallerReached };
  const isLinkChanged = isReplacingBuiltins || isHostChanging() || isCallerReached;
  for (const object of reached) {
    if (direct.has(object)) for (const name of setAnywhere) setField(object, name);
    const isChanged = isLinkChanged || (isEverythingWritten && direct.has(object));
    if (isChanged || !isStill(object)) items.add(object);
  }
  for (const object of fields.keys()) {
    if (items.has(object)) fields.delete(object);
  }
  const reach: Reach = {
    items,
    fields,
    reached: new Set([...(earlier?.reached ?? []), ...reached]),
    direct: new Set([...(earlier?.direct ?? []), ...direct]),
    named,
    builtinKeys,
    keysAnywhere: new Set<Key>([
      ...(earlier?.keysAnywhere ?? []),
      ...setAnywhere,
      ...(isEverythingWritten ? [ANY_KEY] : []),
    ]),
    isHoldingBuiltins: isHoldingBuiltins || earlier?.isHoldingBuiltins === true,
    isMovingObjects: isMovingObjects || isHoldingChanges || isHidden || isLinkChanged,
    isMakingWriters:
      earlier?.isMakingWriters === true ||
      isHoldingChanges ||
      isHidden ||
      isLinkChanged ||
      (options.held.length > 0 && writes.length > 0) ||
      writes.some((write) => isInMadeFunction(write.root, write.code.node)),
    isCallerReached,
    isReplacingBuiltins,
    isHostReached: isHostReached || isHostKept,
    isHandingOver: isHostChanging(),
    isHostHolding,
    isHostLending,
  };
  return { reach, isCallerReached };
};
