import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { getArithmetic } from "./arithmetic";
import type { ReplacedCall } from "./called-results";
import { Pending, Thrown, type Heap, type ObjectChange, type ObjectState } from "./heap";
import { readUsage, type LoopRule } from "./interpreter";
import { createChoice, type OpenedValues } from "./opened-values";
import { listSettledAssumptions } from "./settled-assumptions";
import {
  UNKNOWN,
  TextKey,
  Choice,
  createDataProperty,
  getElements,
  getFieldPath,
  isFromCaller,
  isOpaque,
  JsObject,
  listParts,
  PrivateName,
  Quotient,
  Symbolic,
  type ArrayBase,
  type Binding,
  type JsValue,
  type MemberKey,
  type Property,
  type Stored,
} from "./values";

/** Ends a path that a contract says nothing about. */
export class Vacuous {
  readonly isAssumedAway: boolean;

  constructor(isAssumedAway: boolean) {
    this.isAssumedAway = isAssumedAway;
  }
}

/** Ends a path on which a contract doesn't hold. */
export class Refuted {}

class Unmet {}

interface Specification extends Formula {
  getCells: JsObject | undefined;
  subjectType: ts.Type | undefined;
}

interface Assumption extends Specification {
  target: JsValue;
}

interface Formula {
  spec: JsValue;
  holds: JsValue;
}

interface LoopSpecification extends Formula {
  owner: ts.Node;
}

interface Activation extends Formula {
  subject: JsValue;
  self: JsValue;
  argumentList: JsValue;
  before: JsValue;
  isEntered: boolean;
  isRunning: boolean;
  assumptions: Assumption[];
  calls: { target: JsValue; call: JsObject }[];
}

interface LoopFrame {
  node: ts.Node;
  mark: number;
  receiver: JsValue;
  args: readonly JsValue[];
}

type Cell =
  | { kind: "binding"; binding: Binding; type: ts.Type }
  | { kind: "property"; object: JsObject; key: MemberKey; type: ts.Type };

interface ContractsOptions {
  heap: Heap;
  checker: ts.TypeChecker;
  values: OpenedValues;
  addAssumption: (text: string) => void;
  addUndescribed: (text: string) => void;
  getPath: () => string;
  requireCovered: () => void;
  isHoldingObjects: () => boolean;
  restart: () => never;
}

export type Contracts = ReturnType<typeof createContracts>;

const isLoop = (node: ts.Node) => ts.isIterationStatement(node, false);

const listLoops = (node: ts.Node): ts.Node[] => {
  const loops: ts.Node[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isFunctionLike(child)) return;
    if (isLoop(child)) loops.push(child);
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(node, visit);
  return loops;
};

const getFunctionNode = (value: JsValue) => (value instanceof JsObject ? value.code : undefined);

const getKeyText = (key: MemberKey) =>
  key instanceof PrivateName
    ? key.text
    : key instanceof TextKey
      ? `${UNKNOWN}${String(key)}`
      : String(key);

const createNames = (taken: readonly string[]) => {
  const names = new Set(taken);
  return (name: string) => {
    const unused = names.has(name) ? `${name}#${names.size}` : name;
    names.add(unused);
    return unused;
  };
};

/** Runs the contracts of a lowered program on values that stand for every input. */
export const createContracts = (options: ContractsOptions) => {
  const heap = options.heap;
  const checker = options.checker;
  const values = options.values;
  const defined = new Map<JsValue, Specification & { name: string }>();
  const loopSpecifications = new Map<ts.Node, LoopSpecification>();
  const loopFunctions = new Map<ts.Node, number>();
  const loopCells = new Map<string, Map<string, string>>();
  const loadedBindings = new Map<string, Binding>();
  const loadedObjects = new Map<string, JsObject>();
  let counts: number[] = [];
  let freezeCounts: number[] = [];
  let activations: Activation[] = [];
  let loopFrames: LoopFrame[] = [];
  let callCount = 0;
  let isAssuming = false;
  let quantifierCount = 0;
  let lawQuantifierCount = 0;
  let isMet = false;
  let isBroken = false;
  let readEarlier = new Set<JsObject>();
  let settledAssumptions: ReadonlySet<string> | undefined;
  let start = 0;
  let firstMark = 0;

  const isTrue = (value: JsValue) => heap.test(heap.readTruth(value));

  const isEqual = (left: Stored, right: Stored) =>
    left === right || heap.test(heap.equals(heap.resolve(left), heap.resolve(right)));

  const mark = () => {
    const position = heap.mark();
    counts[position] = heap.getCount();
    freezeCounts[position] = heap.getFreezeCount();
    return position;
  };

  const readList = (value: JsValue): JsValue[] =>
    value instanceof JsObject ? getElements(value).map(heap.resolve) : [];

  const readTyped = (reader: JsValue) => {
    const node = getFunctionNode(reader);
    if (node === undefined || !ts.isArrowFunction(node) || ts.isBlock(node.body)) {
      throw heap.refuse("a part of the state that TLA.modifies names");
    }
    return { body: node.body, type: checker.getTypeAtLocation(node.body) };
  };

  const readCells = (list: JsValue): Cell[] =>
    readList(list).map((item) => {
      const [reader, object, key] = readList(item);
      const typed = readTyped(reader);
      if (object === undefined) {
        const binding =
          reader instanceof JsObject ? reader.findBinding?.(typed.body.getText()) : undefined;
        return { kind: "binding", binding: getPresent(binding), type: typed.type };
      }
      if (!(object instanceof JsObject)) {
        throw heap.refuse(`a write to ${typed.body.getText()}, which holds no object`);
      }
      return { kind: "property", object, key: heap.toKey(key), type: typed.type };
    });

  const readCell = (cell: Cell): JsValue =>
    cell.kind === "binding"
      ? heap.resolve(cell.binding.value)
      : cell.key instanceof PrivateName
        ? heap.readPrivate(cell.object, cell.key)
        : heap.get(cell.object, cell.key);

  const isContainer = (value: JsValue): value is JsObject =>
    value instanceof JsObject && ["Array", "Map", "Set"].includes(value.className);

  const havocArray = (array: JsObject, elementType: ts.Type | undefined, path: string) => {
    if (array.className !== "Array") {
      throw heap.refuse(
        `a call that may change a ${array.className}, which its contract doesn't list`,
      );
    }
    heap.touch(array);
    for (const key of array.properties.keys()) {
      if (typeof key === "string" && /^\d+$/.test(key)) array.properties.delete(key);
    }
    array.base = values.createBase(elementType, path);
  };

  const replaceContainer = (current: JsObject, type: ts.Type, name: string) => {
    if (heap.test(heap.getUnknown(`${name} is kept`, `${name}_isKept`))) return current;
    const next = heap.resolve(values.open(type, name));
    if (isContainer(next)) havocArray(next, values.getElementType(type), `${name} replaced`);
    return next;
  };

  const createPath = (name: string): string => {
    const label = name.replace(/\W+/g, "_");
    let path = `${label}_${++callCount}`;
    while (heap.argumentNames.has(path)) path = `${label}_${++callCount}`;
    return path;
  };

  const havoc = (cell: Cell, name: string, call: ReplacedCall) => {
    const current = readCell(cell);
    call.former.add(current);
    if (isContainer(current)) {
      havocArray(current, values.getElementType(cell.type), `${name} contents`);
      call.kept.add(current);
    }
    const next = heap.results.isUntyped(call)
      ? heap.createDescribed(name)
      : isContainer(current)
        ? replaceContainer(current, cell.type, name)
        : values.open(cell.type, name);
    if (next instanceof Choice || next instanceof JsObject) call.kept.add(next);
    if (cell.kind === "binding") heap.setBinding(cell.binding, next);
    else {
      const known = cell.object.properties.get(cell.key);
      if (known?.kind === "accessor") throw heap.refuse(`a change of the accessor ${name}`);
      heap.setProperty(
        cell.object,
        cell.key,
        known === undefined ? createDataProperty(next) : { ...known, value: next },
      );
    }
  };

  const listFields = (object: JsObject): Stored[] => [
    ...[...object.properties.values()].flatMap((property) =>
      property.kind === "data" ? [property.value] : [],
    ),
    ...[...(object.entries ?? [])].flat(),
    ...(object.base?.added ?? []),
    ...(object.base?.elements.values() ?? []),
    object.typed?.owner,
    object.bytes,
  ];

  const listHeld = (object: JsObject): Stored[] => [
    ...listParts(object),
    ...listFields(object),
    ...(object.listCaptured?.() ?? []),
    ...(object.code === undefined ? [] : [...readUsage(object.code).names]).map(
      (name) => object.findBinding?.(name)?.value,
    ),
  ];

  const listReachable = (
    roots: readonly Stored[],
    list: (object: JsObject) => readonly Stored[] = listFields,
  ) => {
    const found = new Set<JsObject>();
    const waiting = [...roots];
    while (waiting.length > 0) {
      const part = waiting.pop();
      const value = part instanceof Choice ? part.member?.value : part;
      if (!(value instanceof JsObject) || found.has(value) || heap.isBuiltin(value)) continue;
      found.add(value);
      waiting.push(...list(value));
    }
    return found;
  };

  const evaluate = (specification: Formula, call: JsObject) =>
    heap.call(specification.holds, undefined, [call, specification.spec]);

  const createReader = () =>
    heap.createFunction("read", 1, (_receiver, args) => heap.call(args[0], undefined, []));

  const listReached = (roots: readonly Stored[]) => {
    const changes = heap.getEveryChange();
    return listReachable(
      [
        ...roots,
        ...[...changes.bindings.keys()].map((binding) => binding.value),
        ...changes.objects.keys(),
        ...heap.listHanded(),
      ],
      (object) => (heap.isOld(object) && !changes.objects.has(object) ? [] : listHeld(object)),
    );
  };

  const applySpecification = (
    specification: Specification,
    name: string,
    subject: JsObject,
    receiver: JsValue,
    args: readonly JsValue[],
  ) => {
    if (specification.getCells === undefined) {
      throw heap.refuse(
        `a call of ${name}, whose contract doesn't say what it changes: add TLA.modifies(() => [])`,
      );
    }
    const path = createPath(name);
    const before = mark();
    const argumentList = heap.createArray(args);
    const context = heap.createPlain([
      ["this", receiver],
      ["args", argumentList],
      ["pre", createReader()],
      ["post", createReader()],
    ]);
    const cells = readCells(heap.call(specification.getCells, undefined, [context]));
    const replaced = heap.results.begin(
      path,
      defined.has(subject) ? subject : undefined,
      listReached([receiver, ...args]),
    );
    const nameCell = createNames([`${path}.result`, `${path}.error`]);
    for (const cell of cells) {
      const key = cell.kind === "binding" ? cell.binding.name : cell.key;
      havoc(cell, nameCell(getFieldPath(path, key)), replaced);
    }
    replaced.written.clear();
    if (!defined.has(subject)) replaced.kept.clear();
    const signature = specification.subjectType?.getCallSignatures().at(-1);
    const isReturning = heap.test(heap.getUnknown(`${path} returns`, `${path}_returns`));
    const result = isReturning
      ? signature === undefined || heap.results.isUntyped(replaced)
        ? heap.createDescribed(`${path}.result`)
        : heap.resolve(values.open(signature.getReturnType(), `${path}.result`))
      : heap.createDescribed(`${path}.error`);
    replaced.outcome = result;
    const exit = heap.createPlain([
      ["ok", isReturning],
      [isReturning ? "value" : "error", result],
    ]);
    const call = heap.createPlain([
      ["subject", subject],
      ["self", receiver],
      ["args", argumentList],
      ["exit", exit],
      ["before", before],
      ["after", mark()],
    ]);
    const wasAssuming = isAssuming;
    isAssuming = true;
    try {
      const isHeld = isTrue(evaluate(specification, call));
      if (!heap.results.end(replaced, isReturning, isHeld)) throw new Vacuous(true);
    } catch (error) {
      if (!(error instanceof Unmet)) throw error;
      isBroken = true;
    } finally {
      isAssuming = wasAssuming;
    }
    options.addAssumption("each call that a contract stands for ends");
    return { call, isReturning, result };
  };

  const finishCall = (applied: { isReturning: boolean; result: JsValue }) => {
    if (applied.isReturning) return applied.result;
    throw new Thrown(applied.result, heap.node);
  };

  const findAssumption = (activation: Activation | undefined, callee: JsObject) => {
    for (const assumption of activation?.assumptions ?? []) {
      if (assumption.target === callee) return assumption;
    }
    return undefined;
  };

  const callOpened = (callee: JsObject, receiver: JsValue, args: readonly JsValue[]) => {
    const activation = activations.at(-1);
    const name = callee.opened ?? "a callback";
    const assumption = findAssumption(activation, callee);
    if (activation === undefined) {
      throw heap.refuse(
        `a call of ${name}, of which only the type is known: say what it does with TLA.assumes in a contract`,
      );
    }
    if (assumption === undefined) {
      options.addUndescribed(
        `a call of ${name}, of which the contract says nothing with TLA.assumes`,
      );
      throw new Refuted();
    }
    heap.share();
    const applied = applySpecification(
      { ...assumption, subjectType: values.getType(callee) },
      name.replace(/\W+/g, "_"),
      callee,
      receiver,
      args,
    );
    activation.calls.push({ target: callee, call: applied.call });
    return finishCall(applied);
  };

  const constructOpened = (callee: JsObject, args: readonly JsValue[]) => {
    const name = callee.opened ?? "a callback";
    if (!isCallRunning()) {
      throw heap.refuse(`a call of ${name} with new, of which only the type is known`);
    }
    const path = createPath(name);
    heap.changeArguments(args);
    if (!heap.test(heap.getUnknown(`${path} returns`, `${path}_returns`))) {
      throw new Thrown(heap.createOpaque(`${path}.error`), heap.node);
    }
    const signature = values.getType(callee)?.getConstructSignatures().at(-1);
    heap.results.begin(path, undefined, listReached(args));
    return signature === undefined
      ? heap.createOpaque(`${path}.result`)
      : heap.resolve(values.open(signature.getReturnType(), `${path}.result`));
  };

  const replaceCall = (callee: JsObject, receiver: JsValue, args: readonly JsValue[]) => {
    const activation = activations.at(-1);
    const specification = defined.get(callee);
    if (activation?.isRunning === true && specification !== undefined) {
      if (callee === activation.subject && !activation.isEntered) {
        activation.isEntered = true;
        heap.isStartingSubject = true;
      } else if (specification.getCells !== undefined) {
        if (heap.hasSkippedState()) {
          throw heap.refuse(
            "a call whose contract stands for it, after code that the prover skips",
          );
        }
        options.requireCovered();
        return {
          value: finishCall(
            applySpecification(specification, specification.name, callee, receiver, args),
          ),
        };
      }
    }
    if (loopFunctions.size === 0) return undefined;
    const node = getFunctionNode(callee);
    if (node === undefined || !loopFunctions.has(node)) return undefined;
    loopFrames.push({ node, mark: mark(), receiver, args });
    try {
      return { value: getPresent(callee.call)(receiver, args, undefined) };
    } finally {
      loopFrames.pop();
    }
  };

  const haveSamePresence = (left: Property | undefined, right: Property | undefined) =>
    (left?.kind === "data" && right?.kind === "data" && left.optionalPath === right.optionalPath) ||
    (left !== undefined && heap.isPresent(left)) === (right !== undefined && heap.isPresent(right));

  const isSameProperty = (left: Property | undefined, right: Property | undefined) =>
    left === right ||
    (left === undefined || right === undefined
      ? haveSamePresence(left, right)
      : left.isEnumerable === right.isEnumerable &&
        left.isConfigurable === right.isConfigurable &&
        (left.kind === "data"
          ? right.kind === "data" &&
            left.isWritable === right.isWritable &&
            isEqual(left.value, right.value) &&
            haveSamePresence(left, right)
          : right.kind === "accessor" && left.get === right.get && left.set === right.set));

  const getBaseOffset = (base: ArrayBase) => base.added.length - base.removed;

  const readAt = (base: ArrayBase, offset: number) =>
    offset >= -base.removed && offset + base.removed < base.added.length
      ? base.added[offset + base.removed]
      : base.readElement(
          getArithmetic("-", new Symbolic("number", base.length), -offset, heap.node),
        );

  const isUnified = (
    left: ArrayBase,
    right: ArrayBase,
    isSameElement: (left: Stored, right: Stored) => boolean,
  ): boolean => {
    let currentLeft = left;
    let currentRight = right;
    for (;;) {
      const [older, newer] =
        currentLeft.id < currentRight.id
          ? [currentLeft, currentRight]
          : [currentRight, currentLeft];
      if (!isAssuming) {
        return heap.test(
          heap.getUnknown(`array ${newer.id - start} is array ${older.id - start}`, "isSameArray"),
        );
      }
      if (newer.added.length > 0) {
        if (older.added.length === 0) {
          throw heap.refuse(
            "a comparison of two arrays of any length, of which one has more elements added",
          );
        }
        const isSameLast = isSameElement(
          getPresent(newer.added.at(-1)),
          getPresent(older.added.at(-1)),
        );
        if (!isSameLast) return false;
        currentLeft = { ...newer, added: newer.added.slice(0, -1) };
        currentRight = { ...older, added: older.added.slice(0, -1) };
        continue;
      }
      const isSame = heap.getUnknown(
        `array ${newer.length.text} - ${newer.removed} is array ${older.length.text} + ${getBaseOffset(older)}`,
        "isSameArray",
      );
      if (!heap.test(isSame)) return false;
      if (!isEqual(heap.getBaseLength(newer), heap.getBaseLength(older))) return false;
      const removed = Array.from({ length: newer.removed }, (_value, index) =>
        readAt(newer, index - newer.removed),
      );
      heap.defineBase(newer, { ...older, added: [...older.added, ...removed] });
      return true;
    }
  };

  const isSameBase = (
    first: ArrayBase | undefined,
    second: ArrayBase | undefined,
    isSameElement: (left: Stored, right: Stored) => boolean,
  ) => {
    if (first === second) return true;
    if (first === undefined || second === undefined) return false;
    const left = heap.normalizeBase(first);
    const right = heap.normalizeBase(second);
    if (left.id !== right.id) return isUnified(left, right, isSameElement);
    const total = getBaseOffset(left);
    if (total !== getBaseOffset(right)) return false;
    for (let offset = -Math.max(left.removed, right.removed); offset < total; offset++) {
      if (!isSameElement(readAt(left, offset), readAt(right, offset))) return false;
    }
    return true;
  };

  const isSameState = (
    before: ObjectState,
    after: ObjectState,
    allowed: ReadonlySet<MemberKey>,
  ) => {
    const keys = new Set([...before.properties.keys(), ...after.properties.keys()]);
    const first = [...(before.entries ?? [])];
    const second = [...(after.entries ?? [])];
    return (
      before.prototype === after.prototype &&
      before.isExtensible === after.isExtensible &&
      before.unknownKeys === after.unknownKeys &&
      Object.is(before.time, after.time) &&
      isSameBase(before.base, after.base, isEqual) &&
      first.length === second.length &&
      first.every(
        (entry, index) =>
          isEqual(entry[0], second[index][0]) && isEqual(entry[1], second[index][1]),
      ) &&
      [...(before.elements ?? [])].every((element, index) =>
        Object.is(element, after.elements?.[index]),
      ) &&
      [...keys].every(
        (key) =>
          allowed.has(key) || isSameProperty(before.properties.get(key), after.properties.get(key)),
      )
    );
  };

  const isOlder = (item: Binding | JsObject, position: number) =>
    item.id < counts[position] || (item instanceof JsObject && isFromCaller(item));

  const isFramed = (before: number, after: number, getCells: JsValue) => {
    if (heap.isInterruptedSince(before) && options.isHoldingObjects()) {
      return heap.createUnknown("boolean");
    }
    if (heap.hasAddedToHosts()) {
      throw heap.refuse("TLA.modifies of a call that changes more than the program's objects");
    }
    if (freezeCounts[before] !== freezeCounts[after]) {
      throw heap.refuse("TLA.modifies of a call that freezes an object that it didn't make");
    }
    const listed = heap.runAt(before, () =>
      readCells(heap.call(getCells, undefined, [])).map((cell) => ({ cell, held: readCell(cell) })),
    );
    const difference = heap.getDifference(before, after);
    const replaced = heap.runAt(after, () =>
      listed.flatMap((item) => (isContainer(item.held) ? [readCell(item.cell)] : [])),
    );
    const whole = new Set([...listed.map((item) => item.held), ...replaced].filter(isContainer));
    return (
      difference.objects.every((change) => {
        if (!isOlder(change.object, before)) return true;
        if (whole.has(change.object) || heap.channelLists.has(change.object)) return true;
        const allowed = new Set(
          listed.flatMap((item) =>
            item.cell.kind === "property" && item.cell.object === change.object
              ? [item.cell.key]
              : [],
          ),
        );
        return isSameState(change.before, change.after, allowed);
      }) &&
      difference.bindings.every(
        (change) =>
          !isOlder(change.binding, before) ||
          listed.some(
            (item) => item.cell.kind === "binding" && item.cell.binding === change.binding,
          ) ||
          (!heap.runAt(before, () => heap.isUnread(change.binding)) &&
            isEqual(change.before, change.after)),
      )
    );
  };

  const isWeakKept = (change: ObjectChange) =>
    change.object.className.startsWith("Weak") &&
    isSameState(change.before, change.after, new Set());

  const readFrom = (from: number, now: number, reader: JsValue) => {
    const difference = heap.getDifference(from, now);
    const changed = new Set(
      difference.objects.flatMap((change) => (isWeakKept(change) ? [] : [change.object])),
    );
    const unread = heap.unread;
    const copies = new Map<JsObject, JsObject>();

    const isTouched = (value: JsObject) =>
      [...listReachable([value])].some((object) => changed.has(object));

    const pin = (value: JsObject) => {
      for (const object of listReachable([value])) {
        for (const property of object.properties.values()) {
          if (property.kind === "data" && property.value instanceof Choice) {
            property.value.isEarlier ||= property.value.member === undefined;
          }
        }
      }
    };

    const copyStored = (stored: Stored): Stored =>
      stored instanceof Choice && stored.member === undefined
        ? createChoice(() => heap.runAt(from, () => copy(heap.resolve(stored))))
        : copy(heap.resolve(stored));

    const copy = (value: JsValue): JsValue => {
      if (!(value instanceof JsObject) || changed.size === 0) return value;
      const known = copies.get(value);
      if (known !== undefined) return known;
      if (!isTouched(value)) {
        pin(value);
        return value;
      }
      if (heap.hasUnreadFields(value)) throw heap.createUnread();
      if (value.bytes !== undefined) {
        throw heap.refuse("pre or post of an ArrayBuffer or a DataView that the call changed");
      }
      const copied = heap.createObject(value.className, value.prototype);
      copies.set(value, copied);
      copied.origin = value.origin ?? value;
      copied.opened = value.opened;
      copied.openedTuple = value.openedTuple;
      copied.isPlain = value.isPlain;
      copied.unknownKeys = value.unknownKeys;
      copied.time = value.time;
      copied.primitive = value.primitive;
      copied.pattern = value.pattern;
      copied.call = value.call;
      copied.isConstructor = value.isConstructor;
      copied.source = value.source;
      copied.getClosure = value.getClosure;
      copied.code = value.code;
      copied.listCaptured = value.listCaptured;
      copied.findBinding = value.findBinding;
      copied.boundTarget = value.boundTarget;
      if (value.typed !== undefined) {
        copied.typed = { elements: value.typed.elements.slice(), owner: copied };
      }
      const base = value.base;
      if (base !== undefined) {
        const elements = new Map(
          [...base.elements].map((entry) => [entry[0], copyStored(entry[1])] as const),
        );
        copied.base = {
          ...base,
          added: base.added.map(copyStored),
          elements,
          readElement: (index) => {
            const text = heap.getLabel(index);
            if (!elements.has(text)) {
              const element = heap.runAt(from, () => copy(heap.resolve(base.readElement(index))));
              elements.set(text, element);
            }
            return elements.get(text);
          },
        };
      }
      for (const [key, property] of value.properties) {
        heap.setMember(
          copied,
          key,
          property.kind === "data" && !(key === "prototype" && value.call !== undefined)
            ? { ...property, value: copyStored(property.value) }
            : property,
        );
      }
      if (value.entries !== undefined) {
        copied.entries = new Map(
          [...value.entries].map((entry) => [copy(entry[0]), copy(entry[1])]),
        );
      }
      return copied;
    };
    heap.unread = undefined;
    try {
      const read = heap.runAt(from, () => copy(heap.call(reader, undefined, [])));
      if (heap.isInterrupted()) for (const object of listReachable([read])) readEarlier.add(object);
      return read;
    } finally {
      heap.unread = unread;
    }
  };

  const listPrivateFields = (object: JsObject) => {
    const fields: JsValue[] = [];
    for (const [key, property] of object.properties) {
      if (!(key instanceof PrivateName) || key.text === "stack") continue;
      if (property.kind === "data" && property.isWritable) {
        fields.push(key.id, heap.resolve(property.value));
      }
    }
    return fields;
  };

  const isKnownObject = (value: JsValue) => value instanceof JsObject && !isOpaque(value);

  const requireComparable = (left: JsValue, right: JsValue) => {
    if (!heap.isInterrupted()) return;
    const others = listReachable([right]);
    for (const object of listReachable([left])) {
      if (others.has(object) && readEarlier.has(object)) heap.requireUnchanged(object);
    }
  };

  const isDeepEqual = (
    left: Stored,
    right: Stored,
    seen: readonly (readonly [JsObject, JsObject])[] = [],
  ): boolean => {
    const first = heap.resolve(left);
    const second = heap.resolve(right);
    heap.requireUnchanged(first);
    heap.requireUnchanged(second);
    if (first === second) return true;
    if (!(first instanceof JsObject) || !(second instanceof JsObject))
      return isEqual(first, second);
    if (
      (first.call !== undefined || second.call !== undefined) &&
      (first.origin ?? first) !== (second.origin ?? second)
    ) {
      return false;
    }
    if (first.className !== second.className || first.prototype !== second.prototype) return false;
    if (seen.some((pair) => pair[0] === first && pair[1] === second)) return true;
    const isSameInner = (innerLeft: Stored, innerRight: Stored) =>
      isDeepEqual(innerLeft, innerRight, [...seen, [first, second]]);
    if (first.base !== undefined && second.base !== undefined) {
      return isSameBase(first.base, second.base, isSameInner);
    }
    if (first.base !== undefined || second.base !== undefined) {
      const length = heap.get(first, "length");
      if (!isEqual(length, heap.get(second, "length"))) return false;
      const count = [first, second].map((array) =>
        array.base === undefined ? getElements(array).length : 0,
      );
      return Array.from({ length: Math.max(...count) }, (_value, index) => index).every((index) =>
        isSameInner(heap.readElement(first, index), heap.readElement(second, index)),
      );
    }
    if (first.entries !== undefined || second.entries !== undefined) {
      throw heap.refuse("TLA.eq of a Map or a Set in a value that only its type describes");
    }
    if (first.bytes !== undefined) throw heap.refuse("TLA.eq of an ArrayBuffer or a DataView");
    if (
      !Object.is(first.time, second.time) ||
      String(first.typed?.elements) !== String(second.typed?.elements) ||
      String(first.pattern) !== String(second.pattern) ||
      !isSameInner(first.primitive, second.primitive)
    ) {
      return false;
    }
    if (!hasSameUnknownKeys(first, second)) {
      throw heap.refuse("TLA.eq of a copy of a value whose type says nothing about it");
    }
    const keys = new Set([...first.properties.keys(), ...second.properties.keys()]);
    return [...keys].every((key) => {
      const one = first.properties.get(key);
      const two = second.properties.get(key);
      return one?.kind === "data" && two?.kind === "data"
        ? isSameInner(one.value, two.value) && haveSamePresence(one, two)
        : isSameProperty(one, two);
    });
  };

  const hasSameUnknownKeys = (first: JsObject, second: JsObject) => {
    const one = first.unknownKeys;
    const two = second.unknownKeys;
    return (
      one === two ||
      (one !== undefined &&
        two !== undefined &&
        one.source === two.source &&
        one.isPrototypeUnknown === two.isPrototypeUnknown &&
        one.missing.size === two.missing.size &&
        [...one.missing].every((key) => two.missing.has(key)))
    );
  };

  const isDescribedByType = (value: JsValue) =>
    value instanceof JsObject &&
    (value.base !== undefined || value.opened !== undefined || value.unknownKeys !== undefined);

  const openParameters = (holds: JsValue) => {
    const node = getFunctionNode(holds);
    if (node === undefined || !ts.isArrowFunction(node)) {
      throw heap.refuse("TLA.forall of anything but an arrow function");
    }
    const round = ++callCount;
    return node.parameters.map((parameter, index) => {
      const name = ts.isIdentifier(parameter.name) ? parameter.name.text : `argument${index + 1}`;
      const path = `${name}_${round}`;
      return heap.resolve(
        values.open(
          checker.getTypeAtLocation(parameter),
          heap.argumentNames.has(path) ? createPath(name) : path,
        ),
      );
    });
  };

  const assume = (holds: JsValue, text: JsValue) => {
    if (
      settledAssumptions !== undefined &&
      quantifierCount === 0 &&
      !settledAssumptions.has(heap.toText(text))
    ) {
      return true;
    }
    if (!isTrue(heap.equals(holds, true))) {
      if (isAssuming || quantifierCount > 0) throw new Unmet();
      throw new Vacuous(true);
    }
    if (!isAssuming && quantifierCount <= lawQuantifierCount) {
      options.addAssumption(heap.toText(text));
    }
    return true;
  };

  const runQuantified = (run: JsValue, unmet: JsValue) => {
    quantifierCount += 1;
    try {
      return heap.call(run, undefined, []);
    } catch (error) {
      if (!(error instanceof Unmet)) throw error;
      return unmet;
    } finally {
      quantifierCount -= 1;
    }
  };

  const runLaw = (run: JsValue) => {
    lawQuantifierCount = 1;
    const holds = heap.call(run, undefined, []);
    if (!isMet) throw new Vacuous(true);
    return holds;
  };

  const enter = (args: readonly JsValue[]) => {
    const subject = args[0];
    const self = args[1];
    const list = args[2];
    const before = args[3];
    const spec = args[4];
    const holds = args[5];
    const activation: Activation = {
      subject,
      self,
      argumentList: list,
      before,
      spec,
      holds,
      isEntered: false,
      isRunning: false,
      assumptions: [],
      calls: [],
    };
    activations.push(activation);
    const pending = heap.createOpaque("how a call ended");
    heap.pending = pending;
    const node = getFunctionNode(spec);
    settledAssumptions = node === undefined ? new Set() : listSettledAssumptions(node, checker);
    const call = heap.createPlain([
      ["subject", subject],
      ["self", self],
      ["args", list],
      ["exit", pending],
      ["before", before],
      ["after", pending],
      ["locals", undefined],
    ]);
    try {
      heap.runAt(mark(), () => evaluate({ spec, holds }, call));
    } catch (error) {
      if (!(error instanceof Pending) && !(error instanceof Thrown)) throw error;
    } finally {
      heap.pending = undefined;
      settledAssumptions = undefined;
    }
    activation.isRunning = true;
    return undefined;
  };

  const listParameters = (activation: Activation) =>
    defined
      .get(activation.subject)
      ?.subjectType?.getCallSignatures()
      .at(-1)
      ?.getParameters()
      .flatMap((parameter) => parameter.valueDeclaration ?? [])
      .filter(ts.isParameter) ?? [];

  const isRest = (parameter: ts.ParameterDeclaration) => parameter.dotDotDotToken !== undefined;

  const claimArguments = (activation: Activation) => {
    const hasRest = listParameters(activation).some(isRest);
    if (hasRest) heap.noteOpenEnd();
    heap.claimedArguments = { list: activation.argumentList, hasRest };
  };

  const isCallRunning = () =>
    activations.at(-1)?.isRunning === true &&
    !isAssuming &&
    loopSpecifications.size === 0 &&
    heap.pending === undefined &&
    heap.unread === undefined;

  const holdsWithoutOutcome = () => {
    const activation = activations.at(-1);
    if (
      activation?.isRunning !== true ||
      loopSpecifications.size > 0 ||
      listParameters(activation).some(isRest)
    ) {
      return false;
    }
    activation.isRunning = false;
    heap.results.noteGiven(activation.subject, undefined);
    const pending = heap.createOpaque("how a call ended");
    heap.pending = pending;
    claimArguments(activation);
    heap.unread = {
      count: heap.getCount(),
      changes: heap.getChangedKeys(
        activation.subject instanceof JsObject ? activation.subject.code : undefined,
        { isAssumed: false },
      ),
    };
    const call = heap.createPlain([
      ["subject", activation.subject],
      ["self", activation.self],
      ["args", activation.argumentList],
      ["exit", pending],
      ["before", activation.before],
      ["after", pending],
      ["locals", undefined],
    ]);
    try {
      return heap.runAt(mark(), () => heap.test(heap.equals(evaluate(activation, call), true)));
    } catch (error) {
      const isUnknown =
        error instanceof Pending ||
        error instanceof Thrown ||
        error instanceof Refuted ||
        error instanceof Unmet ||
        error instanceof TlaTypeScriptError;
      if (!isUnknown) throw error;
      return false;
    } finally {
      heap.pending = undefined;
      heap.unread = undefined;
      heap.claimedArguments = undefined;
    }
  };

  const listCalls = (args: readonly JsValue[]) => {
    const target = args[0];
    const spec = args[1];
    const holds = args[2];
    const getCells = args[3];
    const text = args[4];
    const activation = getPresent(activations.at(-1));
    if (heap.pending !== undefined) {
      if (spec !== undefined) {
        options.addAssumption(heap.toText(text));
        activation.assumptions.push({
          target,
          spec,
          holds,
          getCells: getCells instanceof JsObject ? getCells : undefined,
          subjectType: undefined,
        });
      }
      return heap.pending;
    }
    if (heap.isStateLost()) {
      throw heap.refuse("the calls of a function whose code the prover skips in part");
    }
    return heap.createArray(
      activation.calls.flatMap((logged) =>
        logged.target === target
          ? [
              heap.createPlain([
                ["this", heap.get(logged.call, "self")],
                ["args", heap.get(logged.call, "args")],
                ["exit", heap.get(logged.call, "exit")],
              ]),
            ]
          : [],
      ),
    );
  };

  const define = (args: readonly JsValue[]) => {
    const subject = args[0];
    const spec = args[1];
    const getCells = args[2];
    const holds = args[3];
    const name = args[4];
    const reader = args[5];
    if (defined.has(subject)) throw heap.refuse(`two contracts of ${heap.toText(name)}`);
    defined.set(subject, {
      spec,
      holds,
      name: heap.toText(name),
      getCells: getCells instanceof JsObject ? getCells : undefined,
      subjectType: readTyped(reader).type,
    });
    return undefined;
  };

  const addLoop = (args: readonly JsValue[]) => {
    const node = getFunctionNode(args[0]);
    if (node === undefined) throw heap.refuse("TLA.loopInvariant of a value that isn't a function");
    const index = loopFunctions.get(node) ?? 0;
    const loop = listLoops(node).at(index);
    if (loop === undefined) {
      throw new TlaTypeScriptError(
        `This function has ${index} loops, and TLA.loopInvariant gives one more than that`,
        heap.node,
      );
    }
    if (ts.isForOfStatement(loop) || ts.isForInStatement(loop)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove an invariant of a for…of or for…in loop: write the loop with an index",
        loop,
      );
    }
    loopFunctions.set(node, index + 1);
    loopSpecifications.set(loop, { owner: node, spec: args[1], holds: args[2] });
    return undefined;
  };

  const getKind = (value: Stored) => {
    const resolved = heap.resolve(value);
    if (typeof resolved === "number" || resolved instanceof Quotient) return "number";
    if (typeof resolved === "boolean" || typeof resolved === "string") return typeof resolved;
    return resolved instanceof Symbolic ? resolved.type : "opaque";
  };

  const getLoopRule = (node: ts.Node, getLocals: () => JsObject): LoopRule | undefined => {
    const specification = loopSpecifications.get(node);
    const frame = loopFrames.findLast((inner) => inner.node === specification?.owner);
    if (specification === undefined || frame === undefined) return undefined;
    const place = `${node.getSourceFile().fileName}:${node.pos}:${options.getPath()}`;
    const known = loopCells.get(place) ?? new Map<string, string>();
    loopCells.set(place, known);
    const getName = (item: { id: number }) =>
      heap.isOld(item) ? `${item.id}` : `+${item.id - start}`;
    let head = 0;

    const holdsNow = () => {
      const now = mark();
      const call = heap.createPlain([
        ["subject", undefined],
        ["self", frame.receiver],
        ["args", heap.createArray(frame.args)],
        ["exit", undefined],
        ["before", frame.mark],
        ["after", now],
        ["locals", getLocals()],
      ]);
      return heap.runAt(now, () => isTrue(evaluate(specification, call)));
    };

    const openKind = (kind: string, path: string): Stored =>
      kind === "number"
        ? values.open(checker.getNumberType(), path)
        : kind === "boolean"
          ? values.open(checker.getBooleanType(), path)
          : kind === "string"
            ? values.open(checker.getStringType(), path)
            : heap.createOpaque(path);

    const forget = (bindings: readonly Binding[]) => {
      const loopPath = createPath("loop");
      const objects = new Map<string, JsObject>();
      const loaded = heap.getDifference(firstMark, mark());
      for (const object of listReachable([
        frame.receiver,
        ...frame.args,
        ...bindings.map((binding) => heap.resolve(binding.value)),
        ...loaded.objects.flatMap((change) => (heap.isOld(change.object) ? [change.object] : [])),
        ...loaded.bindings.flatMap((change) => (heap.isOld(change.binding) ? [change.after] : [])),
      ])) {
        objects.set(getName(object), object);
      }
      const nameCell = createNames([]);
      const namedBindings = new Map(bindings.map((binding) => [getName(binding), binding]));
      for (const [cell, kind] of known) {
        const [owner, key] = cell.split(/ (.*)/s);
        const path = nameCell(getFieldPath(loopPath, key));
        const binding = namedBindings.get(owner) ?? loadedBindings.get(owner);
        const object = objects.get(owner) ?? loadedObjects.get(owner);
        if (binding !== undefined) heap.setBinding(binding, openKind(kind, path));
        else if (object !== undefined && key === "[]") {
          const type = values.getType(object);
          havocArray(object, type && values.getElementType(type), path);
        } else if (object !== undefined) {
          const property = [...object.properties].find((entry) => getKeyText(entry[0]) === key);
          if (property?.[1].kind === "data") {
            heap.setProperty(object, property[0], {
              ...property[1],
              value: openKind(kind, path),
            });
          }
        } else {
          throw heap.refuse(
            `a loop with an invariant that writes ${key} of an object that no variable of the function reaches`,
          );
        }
      }
      head = mark();
    };

    const requireForgotten = () => {
      const difference = heap.getDifference(head, mark());
      let isKnown = true;
      const add = (cell: string, kind: string) => {
        const old = known.get(cell);
        if (old === kind || old === "opaque") return;
        known.set(cell, old === undefined ? kind : "opaque");
        isKnown = false;
      };
      for (const change of difference.bindings) {
        if (change.binding.id >= counts[head] || change.before === change.after) continue;
        const kind = getKind(change.before);
        if (heap.isOld(change.binding)) {
          loadedBindings.set(getName(change.binding), change.binding);
        }
        add(
          `${getName(change.binding)} ${change.binding.name}`,
          kind === getKind(change.after) ? kind : "opaque",
        );
      }
      for (const change of difference.objects) {
        if (change.object.id >= counts[head]) {
          if (change.object.opened === undefined) continue;
          throw heap.refuse("a loop that writes into an object that it finds as it runs");
        }
        if (change.before.entries !== undefined) {
          throw heap.refuse("an invariant of a loop that writes into a Map or a Set");
        }
        if (heap.isOld(change.object)) loadedObjects.set(getName(change.object), change.object);
        if (change.object.className === "Array") {
          add(`${getName(change.object)} []`, "array");
          continue;
        }
        for (const [key, after] of change.after.properties) {
          const before = change.before.properties.get(key);
          if (before === after || after.kind !== "data") continue;
          if (before?.kind !== "data")
            throw heap.refuse("a loop that adds a property to an object");
          const kind = getKind(before.value);
          add(
            `${getName(change.object)} ${getKeyText(key)}`,
            kind === getKind(after.value) ? kind : "opaque",
          );
        }
      }
      if (!isKnown) options.restart();
    };

    return {
      begin: (bindings) => {
        if (!holdsNow()) isBroken = true;
        forget(bindings);
        if (!holdsNow()) throw new Vacuous(false);
        options.addAssumption("each loop that has a TLA.loopInvariant ends");
      },
      finish: () => {
        requireForgotten();
        if (!holdsNow()) throw new Refuted();
        throw new Vacuous(false);
      },
    };
  };

  const getMark = (value: JsValue) => {
    heap.requireDescribed(value);
    if (typeof value !== "number") throw heap.refuse("a mark of the state");
    return value;
  };

  const runStateMethod = (name: string, args: readonly JsValue[]): JsValue => {
    if (name === "define") return define(args);
    if (name === "loop") return addLoop(args);
    if (name === "mark") return mark();
    if (name === "at") {
      return heap.runAt(getMark(args[0]), () => heap.call(args[1], undefined, []));
    }
    if (name === "read") {
      const from = getMark(args[0]);
      return readFrom(from, mark(), args[1]);
    }
    if (name === "frame") return isFramed(getMark(args[0]), getMark(args[1]), args[2]);
    if (name === "equal") {
      requireComparable(args[0], args[1]);
      return isDescribedByType(args[0]) || isDescribedByType(args[1])
        ? isDeepEqual(args[0], args[1])
        : undefined;
    }
    if (name === "one") {
      heap.requireUnchanged(args[0]);
      heap.requireUnchanged(args[1]);
      return args.every(isKnownObject)
        ? args[0] === args[1]
        : heap.equalsStrictly(args[0], args[1]);
    }
    if (name === "assume") return assume(args[0], args[1]);
    if (name === "try") return runQuantified(args[0], args[1]);
    if (name === "law") return runLaw(args[0]);
    if (name === "met") {
      isMet = true;
      return undefined;
    }
    if (name === "private") {
      const holder = args[0];
      return heap.createArray(holder instanceof JsObject ? listPrivateFields(holder) : []);
    }
    if (name === "refuse") throw heap.refuse(String(args[0]));
    if (name === "forall") return heap.call(args[0], undefined, openParameters(args[0]));
    if (name === "enter") return enter(args);
    if (name === "leave") {
      const activation = getPresent(activations.at(-1));
      activation.isRunning = false;
      claimArguments(activation);
      const difference = heap.getDifference(getMark(activation.before), mark());
      heap.results.noteGiven(activation.subject, [
        args[0],
        ...difference.bindings.map((change) => change.after),
        ...difference.objects.flatMap((change) => [
          ...listParts(change.after),
          ...(change.after.base?.added ?? []),
        ]),
      ]);
      return undefined;
    }
    if (name === "calls") return listCalls(args);
    throw heap.refuse(`the state method ${name}`);
  };

  return {
    runStateMethod,
    callOpened,
    constructOpened,
    replaceCall,
    getLoopRule,
    hasLoopRules: () => loopSpecifications.size > 0,
    didBreak: () => isBroken,
    isCallRunning,
    isSubject: (value: JsObject) => defined.has(value),
    holdsWithoutOutcome,
    reset: () => {
      counts = [];
      freezeCounts = [];
      activations = [];
      heap.claimedArguments = undefined;
      loopFrames = [];
      callCount = 0;
      isAssuming = false;
      quantifierCount = 0;
      lawQuantifierCount = 0;
      isMet = false;
      isBroken = false;
      readEarlier = new Set();
      start = heap.getCount();
      values.reset();
      firstMark = mark();
    },
  };
};
