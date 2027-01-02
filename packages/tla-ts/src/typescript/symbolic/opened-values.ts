import ts from "@typescript/typescript6";
import { getPresent } from "../../get-present";
import { getDomain, isBooleanType, isNumberType, isStringType } from "../proof-domains";
import { getBinary, getNumber, MEMBER, PLUS, RANGE, simple } from "../proof-values";
import { isInTarget } from "../same/top-level";
import { isLibraryNode } from "./class-members";
import { isNumericKey, type Heap } from "./heap";
import { createHostTypes } from "./host-types";
import { createSharedTypes, findProperty, isOptional } from "./shared-types";
import { ask, isListLength, isOtherObject, isOtherValue } from "./unknown-samples";
import {
  Choice,
  createDataProperty,
  getFieldPath,
  getOpenedPath,
  Impossible,
  isFromCaller,
  isOfOpenKind,
  isOpaque,
  JsObject,
  PrivateName,
  Symbolic,
  type ArrayBase,
  type ClassField,
  type DataProperty,
  type JsValue,
  type Key,
  type MemberKey,
  type PrivateMethod,
  type Stored,
  type Property,
} from "./values";

interface Known {
  object: JsObject;
  type: ts.Type;
}

interface Opening {
  object: JsObject;
  path: string;
  fill: (path: string) => void;
}

export interface FoundClass {
  created: JsObject;
  listFields: () => readonly ClassField[];
  listMethods: () => readonly PrivateMethod[];
}

export interface OpenedValuesOptions {
  heap: Heap;
  checker: ts.TypeChecker;
  findClass: (declaration: ts.ClassLikeDeclaration) => FoundClass | undefined;
  /** Whether a caller can hold an instance of a class. */
  isReachable: (declaration: ts.ClassLikeDeclaration) => boolean;
  /** Whether the program's own code may give a value a type that the value doesn't have. */
  isCasting: () => boolean;
  createParameter: (path: string, domain: string) => string;
  callOpened: (callee: JsObject, receiver: JsValue, args: readonly JsValue[]) => JsValue;
  constructOpened: (callee: JsObject, args: readonly JsValue[]) => JsValue;
  addAssumption: (text: string) => void;
}

export type OpenedValues = ReturnType<typeof createOpenedValues>;

const HIDDEN_FLAGS = ts.ModifierFlags.Private | ts.ModifierFlags.Protected;

const UNKNOWN_FLAGS =
  ts.TypeFlags.Any |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.Never |
  ts.TypeFlags.Void |
  ts.TypeFlags.ESSymbolLike;

const isSameNode = (left: ts.Node, right: ts.Node) =>
  left.pos === right.pos && left.getSourceFile().fileName === right.getSourceFile().fileName;

const isWritten = (node: ts.Node, name: string): boolean =>
  (ts.isPrivateIdentifier(node) &&
    node.text === name &&
    ts.isPropertyAccessExpression(node.parent) &&
    isInTarget(node.parent)) ||
  ts.forEachChild(node, (child) => isWritten(child, name)) === true;

const readLiteral = (node: ts.Expression): string | number | boolean | undefined => {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node) && Number.isSafeInteger(Number(node.text)))
    return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  return node.kind === ts.SyntaxKind.FalseKeyword ? false : undefined;
};

const readConstantField = (field: ClassField) => {
  const name = field.node.name;
  return ts.isPrivateIdentifier(name) &&
    field.node.initializer !== undefined &&
    !isWritten(field.node.parent, name.text)
    ? readLiteral(field.node.initializer)
    : undefined;
};

const isOwnObject = (value: Stored) => value instanceof JsObject && !isFromCaller(value);

export const createChoice = (pick: (choice: Choice) => JsValue) => {
  const choice: Choice = new Choice(() => ({ text: "", value: pick(choice) }));
  return choice;
};

const LENGTHS = getBinary(RANGE, getNumber(0n), getNumber(2n ** 32n - 1n));

const hasFields = (type: ts.Type) => type.getProperties().length > 0;

const describeEarlierRead = (path: string) =>
  `a read of ${path} from an earlier state, which may be an object that the call changed: read that part inside pre`;

/** Makes values of which a proof knows only the type, part by part as a run reads them. */
export const createOpenedValues = (options: OpenedValuesOptions) => {
  const heap = options.heap;
  const checker = options.checker;
  let known: Known[] = [];
  let functionTypes = new Map<JsObject, ts.Type>();
  const types = createSharedTypes(checker);
  const hostTypes = createHostTypes(checker, heap);
  let openings: Opening[] = [];
  let sharedTypes = new Map<JsObject, ts.Type[]>();
  let declaredKeys = new Map<JsObject, Set<Key>>();
  let indexedKeys = new Map<JsObject, Set<Key>>();
  let removedKeys = new Map<JsObject, Set<Key>>();
  let startingFields = new Map<JsObject, Map<MemberKey, DataProperty>>();
  let startingLengths = new Map<JsObject, Symbolic | number>();
  let hasReopened = false;

  const fill = (object: JsObject, path: string, fillAt: (place: string) => void) => {
    fillAt(path);
    openings.push({ object, path, fill: fillAt });
  };

  const noteStarting = (object: JsObject, key: MemberKey, field: DataProperty) => {
    const fields = startingFields.get(object) ?? new Map<MemberKey, DataProperty>();
    startingFields.set(object, fields.set(key, field));
  };

  const refill = (object: JsObject, key: MemberKey, created: DataProperty, path: string) => {
    const old = object.properties.get(key);
    const isOwn = old?.kind === "data" && isOwnObject(old.value);
    const field = isOwn ? { ...created, value: heap.createOpaque(path) } : created;
    object.properties.set(key, field);
    noteStarting(object, key, field);
  };

  const reopen = () => {
    hasReopened = true;
    for (const opening of openings.slice()) {
      heap.noteChange(opening.object);
      opening.fill(heap.nameUnknown(opening.path));
    }
  };

  const isOfClass = (type: ts.Type) =>
    type.getSymbol()?.declarations?.some(ts.isClassLike) === true;

  const isApartByClass = (left: ts.Type, right: ts.Type) => isOfClass(left) && isEmpty(right);

  const isRelated = (left: JsObject | null | undefined, right: JsObject | null) =>
    left === undefined ||
    left === null ||
    right === null ||
    right === heap.getPrototype("Object") ||
    left === right ||
    isExtending(left, right) ||
    isExtending(right, left);

  const listTypes = (object: JsObject): readonly ts.Type[] =>
    sharedTypes.get(object) ??
    known.flatMap((other) => (other.object === object ? [other.type] : []));

  const isOutOfReach = (type: ts.Type) => {
    const declaration = type.getSymbol()?.declarations?.find(ts.isClassLike);
    return (
      declaration !== undefined &&
      type.getProperties().some(isHidden) &&
      !options.isReachable(declaration)
    );
  };

  const isLacking = (type: ts.Type, other: ts.Type) =>
    isOutOfReach(type) &&
    other
      .getProperties()
      .some((property) => !isOptional(property) && findProperty(type, property) === undefined);

  const isOverlapping = (left: ts.Type, right: ts.Type) =>
    !isApartByClass(left, right) &&
    !isApartByClass(right, left) &&
    (checker.isTypeAssignableTo(left, right) ||
      checker.isTypeAssignableTo(right, left) ||
      (!isLacking(left, right) && !isLacking(right, left) && !types.isObjectApart(left, right)));

  const isEmpty = (type: ts.Type) =>
    type.getProperties().length === 0 &&
    type.getCallSignatures().length === 0 &&
    type.getConstructSignatures().length === 0 &&
    checker.getIndexInfosOfType(type).length === 0 &&
    !isOfClass(type);

  const isIndexed = (type: ts.Type) => checker.getIndexInfosOfType(type).length > 0;

  const isDeclaringKeyOf = (left: ts.Type, right: ts.Type) =>
    left
      .getProperties()
      .some(
        (property) =>
          findProperty(right, property) !== undefined ||
          types.findIndexType(right, property.name) !== undefined,
      );

  const isSharingKey = (left: ts.Type, right: ts.Type) =>
    isEmpty(left) ||
    isEmpty(right) ||
    (isIndexed(left) && isIndexed(right)) ||
    isDeclaringKeyOf(left, right) ||
    isDeclaringKeyOf(right, left);

  const listOfOtherKind = (type: ts.Type) =>
    [
      ...known.flatMap((other) => (other.object.isInstance ? [] : [other.object])),
      ...functionTypes.keys(),
    ].filter((object) =>
      listTypes(object).every((own) => isSharingKey(type, own) && isOverlapping(type, own)),
    );

  const isMaybeSame = (left: JsObject, right: JsObject) => {
    const pairs = listTypes(left).flatMap((type) =>
      listTypes(right).map((other): [ts.Type, ts.Type] => [type, other]),
    );
    return pairs.every(
      (pair) => isOverlapping(pair[0], pair[1]) && !isSharingKey(pair[0], pair[1]),
    );
  };

  const isOfClasses = (left: ts.Type, right: ts.Type) => isOfClass(left) || isOfClass(right);

  const isComparable = (type: ts.Type, other: Known, prototype: JsObject | null | undefined) => {
    const isAnyAsked =
      listTypes(other.object).every((own) => isOverlapping(type, own)) &&
      (isRelated(prototype, other.object.prototype) ||
        checker.isTypeAssignableTo(type, other.type) ||
        checker.isTypeAssignableTo(other.type, type));
    if (!isAnyAsked || heap.isAnyPairAsked) return isAnyAsked;
    const isAsked = listTypes(other.object).every(
      (own) => isSharingKey(type, own) || !isOfClasses(type, own),
    );
    if (!isAsked) heap.isPairSkipped = true;
    return isAsked;
  };

  const requireField = (object: JsObject, key: MemberKey, field: DataProperty, type: ts.Type) => {
    const property = typeof key === "string" ? type.getProperty(key) : undefined;
    if (field.optionalPath === undefined || property === undefined || isOptional(property)) return;
    const next = { ...field, optionalPath: undefined };
    heap.replaceField(object, key, field, next);
    noteStarting(object, key, next);
  };

  const shareType = (object: JsObject, type: ts.Type) => {
    const shared = listTypes(object);
    if (shared.includes(type)) return;
    if (!declaredKeys.has(object)) {
      const own = shared.flatMap((inner) => inner.getProperties());
      declaredKeys.set(object, new Set(own.map((property) => property.name)));
    }
    sharedTypes.set(object, [...shared, type]);
    if (object.primitiveTypes.length > 0) {
      const own = listPrimitiveTypes(type);
      object.primitiveTypes = object.primitiveTypes.filter((name) => own.includes(name));
    }
    object.isList ||= type.isIntersection() && type.types.some(isListType);
    for (const [key, field] of startingFields.get(object) ?? []) {
      requireField(object, key, field, type);
    }
    const isStarting = object.base?.added.length === 0 && object.base.removed === 0;
    if (checker.isTupleType(type) && isStarting && settleTuple(object, type)) {
      openings.push({ object, path: "", fill: () => settleTuple(object, type) });
    } else requireTupleLength(object, type);
  };

  const listLengths = (type: ts.Type) => {
    const length = checker.isTupleType(type) ? type.getProperty("length") : undefined;
    return length && types.listLiterals(checker.getTypeOfSymbol(length), "number");
  };

  const requireTupleLength = (list: JsObject, type: ts.Type) => {
    const start = startingLengths.get(list);
    const lengths = listLengths(type);
    if (start === undefined || lengths === undefined) return;
    if (!lengths.some((length) => heap.test(heap.equals(start, length)))) throw new Impossible();
  };

  const settleTuple = (list: JsObject, type: ts.Type) => {
    const base = list.base;
    const lengths = listLengths(type);
    const hasOnlyIndexes = [...(base?.elements.keys() ?? [])].every((index) =>
      /^number \d+$/.test(index),
    );
    if (base === undefined || lengths === undefined || !hasOnlyIndexes) return false;
    const start = new Symbolic("number", base.length);
    const count = [...lengths].find((literal) => heap.test(heap.equals(start, literal)));
    if (typeof count !== "number") throw new Impossible();
    const values = Array.from({ length: count }, (_value, index) =>
      heap.resolve(base.readElement(index)),
    );
    for (const [index, value] of values.entries()) {
      const member = type.getProperty(String(index));
      const isOfType = member === undefined || isFitting(value, checker.getTypeOfSymbol(member));
      if (!isOfType) throw new Impossible();
    }
    heap.settleLength(list, values);
    return true;
  };

  const isFitting = (value: JsValue, type: ts.Type) => {
    if (value === undefined) return types.hasKind(type, "undefined");
    if (value === null) return types.hasKind(type, "null");
    if (value instanceof JsObject) {
      return (
        types.hasKind(type, "object") && !listTypes(value).some((own) => types.isApart(own, type))
      );
    }
    const kind = value instanceof Symbolic ? value.type : typeof value;
    if (kind !== "boolean" && kind !== "number" && kind !== "string") return true;
    const literals = types.listLiterals(type, kind);
    if (literals === undefined) return true;
    for (const literal of literals) if (heap.test(heap.equals(value, literal))) return true;
    return false;
  };

  const findStartingLength = (object: JsObject) => startingFields.get(object)?.get("length");

  const requireListLength = (object: JsObject) => {
    const length = heap.resolve(findStartingLength(object)?.value);
    const isLength = isOpaque(length)
      ? heap.getUnknown(`${heap.getLabel(length)} is a length`, "isLength", [
          ask(length.key, isListLength),
        ])
      : length instanceof Symbolic && length.type === "number"
        ? new Symbolic("boolean", getBinary(MEMBER, length.value, LENGTHS))
        : isListLength(length);
    if (!heap.test(isLength)) throw new Impossible();
    heap.keepNatural(length);
  };

  const isPushed = (base: ArrayBase, member: JsValue) =>
    base.added.some((value) =>
      value instanceof Choice ? value.member?.value === member : value === member,
    );

  const isOpened = (object: JsObject, key: string, member: JsValue, isElement: boolean) =>
    isElement && object.base !== undefined
      ? !isPushed(object.base, member)
      : startingFields.get(object)?.get(key) === object.properties.get(key);

  const shareMember = (object: JsObject, key: Key, member: JsValue) => {
    if (typeof key !== "string") return;
    const shared = sharedTypes.get(object);
    const isElement = object.className === "Array" && String(Number(key)) === key;
    if (shared === undefined || !isOpened(object, key, member, isElement)) return;
    for (const type of shared) {
      const property = isElement && object.base !== undefined ? undefined : type.getProperty(key);
      const inner =
        isElement && property === undefined
          ? getElementType(type)
          : property && checker.getTypeOfSymbol(property);
      if (inner === undefined) continue;
      if (!isFitting(member, inner)) throw new Impossible();
      if (isFromCaller(member)) {
        shareType(member, checker.getNonNullableType(inner));
      }
    }
  };

  const findShared = (object: JsObject, key: MemberKey) => {
    const found = (sharedTypes.get(object) ?? []).flatMap((type) => {
      const property =
        typeof key === "string" ? type.getProperty(key) : type.getProperties().find(isSpreadable);
      const isMethod =
        isOfClass(type) &&
        ((property?.flags ?? 0) & (ts.SymbolFlags.Accessor | ts.SymbolFlags.Method)) !== 0;
      return property !== undefined && !isMethod && type.getProperties().includes(property)
        ? [property]
        : [];
    });
    return found.find((property) => !isOptional(property)) ?? found.at(0);
  };

  const findIndexed = (object: JsObject, key: string) => {
    for (const type of listTypes(object)) {
      const index = types.findIndexType(type, key);
      if (index !== undefined) return index;
    }
    return undefined;
  };

  const declareInherited = (object: JsObject, key: string, type: ts.Type) => {
    const path = getOpenedPath(object) ?? "";
    const create = (place: string) =>
      heap.test(heap.getUnknown(`${place} is there`, "isPresent"))
        ? createDataProperty(open(type, place))
        : undefined;
    const field = create(getFieldPath(hasReopened ? heap.nameUnknown(path) : path, key));
    if (field !== undefined) {
      heap.addField(object, key, field, { isInitial: !hasReopened });
      noteStarting(object, key, field);
    }
    openings.push({
      object,
      path,
      fill: (place) => {
        const fieldPath = getFieldPath(place, key);
        const next = create(fieldPath);
        if (next === undefined) object.properties.delete(key);
        else refill(object, key, next, fieldPath);
      },
    });
  };

  const declareShared = (object: JsObject, key: Key) => {
    if (typeof key !== "string" && key !== Symbol.isConcatSpreadable) return;
    if (object.properties.has(key)) return;
    const isOfArrays = typeof key === "string" && (isNumericKey(key) || key in Array.prototype);
    if (object.className === "Array" && isOfArrays) return;
    const keys = declaredKeys.get(object) ?? new Set();
    if (keys.has(key)) return;
    const property = findShared(object, key);
    const indexed =
      property === undefined && typeof key === "string" ? findIndexed(object, key) : undefined;
    if (property === undefined && indexed === undefined) return;
    const create = (place: string) =>
      property === undefined
        ? createOptionalField(indexed ?? checker.getUndefinedType(), place)
        : createField(property, place);
    declaredKeys.set(object, keys.add(key));
    if (indexed !== undefined) {
      if (!hasReopened) indexedKeys.set(object, (indexedKeys.get(object) ?? new Set()).add(key));
      if (typeof key === "string" && key in Object.prototype) {
        return declareInherited(object, key, indexed);
      }
    }
    const path = getOpenedPath(object) ?? "";
    const isWritable =
      object.isExtensible ||
      heap.test(heap.getUnknown(`${getFieldPath(path, key)} is writable`, `${path}_isWritable`));
    const field = {
      ...create(getFieldPath(hasReopened ? heap.nameUnknown(path) : path, key)),
      isWritable,
      isConfigurable: object.isExtensible,
    };
    heap.addField(object, key, field, { isInitial: !hasReopened });
    noteStarting(object, key, field);
    openings.push({
      object,
      path,
      fill: (place) =>
        refill(object, key, create(getFieldPath(place, key)), getFieldPath(place, key)),
    });
  };

  const createOptionalField = (type: ts.Type, path: string): DataProperty => ({
    ...createDataProperty(open(checker.getNullableType(type, ts.TypeFlags.Undefined), path)),
    optionalPath: path,
  });

  const createField = (property: ts.Symbol, path: string) => {
    const type = checker.getTypeOfSymbol(property);
    return !isOptional(property)
      ? { ...createDataProperty(open(type, path)), optionalPath: undefined }
      : createOptionalField(type, path);
  };

  const hasKey = (object: JsObject, key: string) => {
    for (let holder: JsObject | null = object; holder !== null; holder = holder.prototype) {
      if (holder.properties.has(key)) return true;
    }
    return false;
  };

  const isOfType = (object: JsObject, type: ts.Type) => {
    if (type.getCallSignatures().length > 0) return false;
    if (checker.isArrayType(type)) return object.className === "Array";
    if (checker.isTupleType(type)) {
      const isHolding = (property: ts.Symbol) =>
        !/^\d+$/.test(property.name) || isOptional(property) || hasKey(object, property.name);
      return (
        object.className === "Array" &&
        (object.base !== undefined || type.getProperties().every(isHolding))
      );
    }
    const declaration = type.getSymbol()?.declarations?.find(ts.isClassLike);
    if (declaration !== undefined) {
      const created = options.findClass(declaration)?.created;
      return created !== undefined && object.prototype === heap.get(created, "prototype");
    }
    return type
      .getProperties()
      .every(
        (property) =>
          isOptional(property) ||
          property.name.startsWith("__@") ||
          object.base !== undefined ||
          hasKey(object, property.name),
      );
  };

  const listCandidates = (type: ts.Type, path: string, className: "Object" | "Array") =>
    (heap.results.isOfCall(path) ? heap.results.listCandidates(path) : heap.listHanded()).filter(
      (object) =>
        (className === "Array"
          ? object.className === "Array"
          : object.className !== "Array" || !isEmpty(type)) && isOfType(object, type),
    );

  const isTuplePair = (type: ts.Type, object: JsObject) =>
    checker.isTupleType(type) || object.openedTuple !== undefined;

  const isAskedNow = (type: ts.Type, object: JsObject) =>
    heap.isAskingTwins || !isTuplePair(type, object);

  const isMaybeTwin = (type: ts.Type, object: JsObject) =>
    isTuplePair(type, object) &&
    listTypes(object).every(
      (own) =>
        isOverlapping(type, own) &&
        ((isListType(type) && object.className === "Array") || isSharingKey(type, own)),
    );

  const watchTwins = (object: JsObject, type: ts.Type) => {
    if (heap.isAskingTwins) return;
    const twins = known.flatMap((other) =>
      other.object !== object && isMaybeTwin(type, other.object) ? [other.object] : [],
    );
    if (twins.length > 0) heap.watchTwins([object, ...twins]);
  };

  const findAlias = (
    type: ts.Type,
    path: string,
    isEarlier: boolean,
    className: "Object" | "Array",
    prototype: JsObject | null | undefined,
  ) => {
    const candidates = [
      ...known
        .flatMap((other) => (isComparable(type, other, prototype) ? [other.object] : []))
        .filter(
          (object) =>
            object.className === className && object.call === undefined && isAskedNow(type, object),
        ),
      ...listCandidates(type, path, className),
      ...(className === "Object" && prototype === undefined
        ? listOfOtherKind(type).filter(
            (object) => !isOfOpenKind(object) && isAskedNow(type, object),
          )
        : []),
      ...(prototype === undefined
        ? heap.listHosts().filter((host) => hostTypes.isOfType(host, type))
        : []),
    ];
    const alias = [...new Set(candidates)].find((object) =>
      heap.test(heap.getUnknown(`${path} is ${heap.getLabel(object)}`, `${path}_isShared`)),
    );
    if (alias !== undefined && isEarlier && heap.isWritten(alias)) {
      throw heap.refuse(describeEarlierRead(path));
    }
    if (alias !== undefined && heap.listHosts().includes(alias)) heap.lendHost(alias);
    if (!isFromCaller(alias)) return alias;
    const length = startingLengths.get(alias);
    const element = getElementType(type);
    const isEmptyList =
      element !== undefined &&
      listTypes(alias).some((other) => types.isApart(getElementType(other) ?? element, element));
    if (isEmptyList && length !== undefined && !heap.test(heap.equals(length, 0))) {
      throw new Impossible();
    }
    shareType(alias, type);
    if (alias.openedTuple !== undefined && !isListType(type)) {
      for (const property of type.getProperties()) declareShared(alias, property.name);
    }
    return alias;
  };

  const findRecord = (type: ts.Type, path: string, isEarlier: boolean) => {
    const found = listOfOtherKind(type).find(
      (object) =>
        isOfOpenKind(object) &&
        isAskedNow(type, object) &&
        heap.test(heap.getUnknown(`${path} is ${heap.getLabel(object)}`, `${path}_isShared`)),
    );
    if (found !== undefined && isEarlier && heap.isWritten(found)) {
      throw heap.refuse(describeEarlierRead(path));
    }
    return found;
  };

  const findSameFunction = (type: ts.Type, path: string, isEarlier: boolean) => {
    const found = [...functionTypes].find(
      (other) =>
        hasFields(other[1]) &&
        isOverlapping(type, other[1]) &&
        heap.test(heap.getUnknown(`${path} is ${heap.getLabel(other[0])}`, `${path}_isShared`)),
    );
    if (found === undefined) {
      const record = findRecord(type, path, isEarlier);
      return record && becomeFunction(record, type);
    }
    if (isEarlier && heap.isWritten(found[0])) throw heap.refuse(describeEarlierRead(path));
    shareType(found[0], type);
    return found[0];
  };

  const becomeFunction = (record: JsObject, type: ts.Type) => {
    shareType(record, type);
    record.call = (receiver, args, newTarget) =>
      newTarget === undefined
        ? options.callOpened(record, receiver, args)
        : options.constructOpened(record, args);
    record.listCaptured = () => [];
    record.prototype = heap.getPrototype("Function");
    record.isConstructor = type.getConstructSignatures().length > 0;
    functionTypes.set(record, type);
    return record;
  };

  const openFunction = (type: ts.Type, path: string) => {
    const opened: JsObject = heap.createFunction(
      path,
      0,
      (receiver, args, newTarget) =>
        newTarget === undefined
          ? options.callOpened(opened, receiver, args)
          : options.constructOpened(opened, args),
      () => [],
    );
    opened.isConstructor = type.getConstructSignatures().length > 0;
    opened.opened = path;
    functionTypes.set(opened, type);
    sharedTypes.set(opened, [type]);
    declaredKeys.set(opened, new Set());
    if (hasFields(type)) assumePlain();
    return opened;
  };

  const assumePlain = () =>
    options.addAssumption(
      "an object has the fields that its type declares, as plain properties, and no object of a module is an argument",
    );

  const createBase = (
    elementType: ts.Type | undefined,
    path: string,
    first: readonly JsValue[] = [],
  ): ArrayBase => {
    const elements = new Map<string, Stored>(
      first.map((element, index) => [heap.getLabel(index), element]),
    );
    const rest = simple(options.createParameter(`${path}.length`, "Nat"));
    return {
      id: heap.createId(),
      length: first.length === 0 ? rest : getBinary(PLUS, rest, getNumber(BigInt(first.length))),
      least: first.length,
      removed: 0,
      added: [],
      elements,
      readElement: (index) => {
        const text = heap.getLabel(index);
        const found = elements.get(text);
        if (found !== undefined || elements.has(text)) return found;
        assumePlain();
        const element =
          elementType === undefined
            ? heap.createOpaque(`${path}[${text}]`)
            : open(elementType, `${path}[${text}]`);
        elements.set(text, element);
        return element;
      },
    };
  };

  const primitives: readonly (readonly [string, ts.Type])[] = [
    ["string", checker.getStringType()],
    ["number", checker.getNumberType()],
    ["boolean", checker.getBooleanType()],
    ["bigint", checker.getBigIntType()],
    ["symbol", checker.getESSymbolType()],
  ];

  const listPrimitiveTypes = (type: ts.Type) =>
    primitives
      .filter((primitive) => checker.isTypeAssignableTo(primitive[1], type))
      .map((primitive) => primitive[0]);

  const isListType = (type: ts.Type) => checker.isArrayType(type) || checker.isTupleType(type);

  const isRecordType = (type: ts.Type) => {
    const value = checker.getIndexTypeOfType(type, ts.IndexKind.String);
    return value !== undefined && (value.flags & ts.TypeFlags.Any) === 0;
  };

  const getElementType = (type: ts.Type) => checker.getIndexTypeOfType(type, ts.IndexKind.Number);

  const register = (object: JsObject, type: ts.Type, path: string) => {
    if (!heap.results.isOfCall(path)) {
      const tested = listCandidates(type, path, object.className === "Array" ? "Array" : "Object");
      for (const other of heap.listHanded()) {
        const isOfOtherType = !heap.isWritten(other) && !isOfType(other, type);
        if (isOfOtherType || tested.includes(other)) heap.handed.setApart(object, other);
      }
    }
    object.opened = path;
    watchTwins(object, type);
    known.push({ object, type });
    heap.results.noteResult(object, type, path);
    return object;
  };

  const openGiven = (object: JsObject, type: ts.Type) => {
    object.opened = object.term;
    object.isList = type.isIntersection() && type.types.some(isListType);
    object.isRecord = isRecordType(type);
    object.primitiveTypes = listPrimitiveTypes(type);
    sharedTypes.set(object, [type]);
    declaredKeys.set(object, new Set(type.getProperties().map((property) => property.name)));
    assumePlain();
  };

  const becomeList = (record: JsObject) => {
    record.className = "Array";
    record.prototype = heap.getPrototype("Array");
    record.properties.delete("length");
  };

  const requireSameLength = (list: JsObject, length: Property | undefined) => {
    if (length?.kind !== "data") return;
    const start = getPresent(startingLengths.get(list));
    if (!heap.test(heap.equals(heap.resolve(length.value), start))) throw new Impossible();
  };

  const openArray = (type: ts.Type, path: string, choice: Choice) => {
    const alias = findAlias(type, path, choice.isEarlier, "Array", undefined);
    if (alias !== undefined) return alias;
    const array = findRecord(type, path, choice.isEarlier) ?? heap.createArray([]);
    const length = array.properties.get("length");
    if (array.className !== "Array") becomeList(array);
    const elementType = getElementType(type);
    fill(array, path, (place) => {
      const settled = [...array.properties].filter((entry) => isNumericKey(String(entry[0])));
      const values = settled.map((entry) =>
        entry[1].kind === "data" ? entry[1].value : undefined,
      );
      const isHoldingOwn = [...(array.base?.added ?? []), ...values].some(isOwnObject);
      for (const entry of settled) array.properties.delete(entry[0]);
      array.base = createBase(isHoldingOwn ? undefined : elementType, place);
      startingLengths.set(array, new Symbolic("number", array.base.length));
    });
    if (array.opened === undefined) return register(array, type, path);
    requireSameLength(array, length);
    shareType(array, type);
    return array;
  };

  const pickLength = (lengths: readonly JsValue[], path: string) =>
    lengths.find(
      (length, index) =>
        index === lengths.length - 1 ||
        heap.test(heap.getUnknown(`${path} has ${String(length)} elements`, `${path}_has`)),
    );

  const openTuple = (type: ts.Type, path: string, choice?: Choice) => {
    const isEarlier = choice?.isEarlier === true;
    const alias = findAlias(type, path, isEarlier, "Array", undefined);
    if (alias !== undefined) return alias;
    const members = type.getProperties().filter((property) => /^\d+$/.test(property.name));
    const record = findRecord(type, path, isEarlier);
    const array = record ?? heap.createArray(members.map(() => undefined));
    const givenLength = record?.properties.get("length");
    if (record !== undefined) becomeList(record);
    const lengths = listLengths(type) ?? [members.length];
    assumePlain();
    fill(array, path, (place) => {
      const length = pickLength(lengths, place);
      array.properties.set("length", {
        ...createDataProperty(length),
        isEnumerable: false,
        isConfigurable: false,
      });
      if (typeof length === "number") startingLengths.set(array, length);
      for (const member of members) {
        if (place === path && record?.properties.has(member.name)) continue;
        if (Number(member.name) >= Number(length)) {
          array.properties.delete(member.name);
          continue;
        }
        const memberPath = `${place}[${member.name}]`;
        const value = open(checker.getTypeOfSymbol(member), memberPath);
        refill(array, member.name, createDataProperty(value), memberPath);
      }
    });
    if (record === undefined) {
      array.openedTuple = path;
      watchTwins(array, type);
      known.push({ object: array, type });
      heap.results.noteResult(array, type, path);
      return array;
    }
    requireSameLength(array, givenLength);
    shareType(array, type);
    return array;
  };

  const isSpreadable = (property: ts.Symbol) => {
    if (!property.name.startsWith("__@isConcatSpreadable@")) return false;
    const owner = checker.resolveName("Symbol", undefined, ts.SymbolFlags.Value, false);
    const symbol = owner && checker.getTypeOfSymbol(owner).getProperty("isConcatSpreadable");
    const type = symbol && checker.getTypeOfSymbol(symbol);
    return type !== undefined && "escapedName" in type && type.escapedName === property.escapedName;
  };

  const isHidden = (property: ts.Symbol) => {
    const declared = property.valueDeclaration;
    if (declared === undefined) return false;
    const name = ts.getNameOfDeclaration(declared);
    return (
      (name !== undefined && ts.isPrivateIdentifier(name)) ||
      (ts.getCombinedModifierFlags(declared) & HIDDEN_FLAGS) !== 0
    );
  };

  const isExtending = (prototype: JsObject, base: JsObject | null) => {
    for (let holder = prototype.prototype; holder !== null; holder = holder.prototype) {
      if (holder === base) return true;
    }
    return false;
  };

  const isOfOtherOwner = (object: JsObject, property: ts.Symbol) => {
    const declared = property.valueDeclaration;
    const owner = declared && ts.findAncestor(declared, ts.isClassDeclaration);
    if (owner === undefined || !isHidden(property) || !ts.isSourceFile(owner.parent)) return false;
    const found = options.findClass(owner);
    const prototype = found && heap.getOwn(found.created, "prototype");
    return (
      prototype?.kind === "data" &&
      prototype.value instanceof JsObject &&
      !isExtending(object, prototype.value)
    );
  };

  const listPrivateFields = (found: FoundClass | undefined) =>
    (found?.listFields() ?? []).filter((field) => field.key instanceof PrivateName);

  const getPrivatePath = (place: string, field: ClassField, fields: readonly ClassField[]) => {
    const hasTwin = fields.some(
      (other) => other !== field && other.node.name.getText() === field.node.name.getText(),
    );
    return `${place}.${field.node.name.getText()}${hasTwin ? ` ${fields.indexOf(field)}` : ""}`;
  };

  const isDeclaring = (property: ts.Symbol, field: ClassField) => {
    const declared = property.valueDeclaration;
    return (
      declared !== undefined &&
      ts.isPropertyDeclaration(declared) &&
      isSameNode(declared.name, field.node.name)
    );
  };

  const createPrivateField = (type: ts.Type, field: ClassField, path: string) => {
    const constant = readConstantField(field);
    if (constant !== undefined) return createDataProperty(constant);
    const property = type.getProperties().find((member) => isDeclaring(member, field));
    return property === undefined
      ? createDataProperty(heap.createOpaque(path))
      : createField(property, path);
  };

  const narrowClass = (object: JsObject, type: ts.Type, found: FoundClass, prototype: JsObject) => {
    heap.setInitialPrototype(object, prototype);
    for (const method of found.listMethods()) {
      if (!object.properties.has(method.name)) {
        heap.addField(object, method.name, method.property, { isInitial: true });
      }
    }
    const path = `${object.opened} as ${checker.typeToString(type)}`;
    const place = hasReopened ? heap.nameUnknown(path) : path;
    const fields = listPrivateFields(found);
    for (const field of fields.filter((inner) => !object.properties.has(inner.key))) {
      const key = getPrivatePath("", field, fields);
      const created = createPrivateField(type, field, `${place}${key}`);
      heap.addField(object, field.key, created, { isInitial: !hasReopened });
      openings.push({
        object,
        path,
        fill: (next) => {
          const name = `${next}${key}`;
          refill(object, field.key, createPrivateField(type, field, name), name);
        },
      });
    }
  };

  const openObject = (type: ts.Type, path: string, choice: Choice) => {
    const declaration = type.getSymbol()?.declarations?.[0];
    const isAnonymous = declaration === undefined || !isLibraryNode(declaration);
    if (!isAnonymous) {
      throw heap.refuse(`a read of ${path}, whose type is ${checker.typeToString(type)}`);
    }
    const found =
      declaration !== undefined && ts.isClassLike(declaration)
        ? options.findClass(declaration)
        : undefined;
    if (declaration !== undefined && ts.isClassLike(declaration) && found === undefined) {
      throw heap.refuse(
        `a value of the class ${checker.typeToString(type)}, which no module that runs declares`,
      );
    }
    const prototype = found === undefined ? undefined : heap.get(found.created, "prototype");
    const parent = prototype instanceof JsObject ? prototype : undefined;
    const isConstructor = type.getConstructSignatures().length > 0;
    const alias = isConstructor
      ? findSameFunction(type, path, choice.isEarlier)
      : findAlias(type, path, choice.isEarlier, "Object", parent);
    if (alias !== undefined) {
      if (found !== undefined && parent !== undefined && isExtending(parent, alias.prototype)) {
        narrowClass(alias, type, found, parent);
      }
      return alias;
    }
    const object = isConstructor
      ? openFunction(type, path)
      : heap.createObject("Object", parent ?? heap.getPrototype("Object"));
    if (isConstructor) {
      declaredKeys.set(object, new Set(type.getProperties().map((property) => property.name)));
    } else register(object, type, path);
    object.isPlain =
      found !== undefined &&
      parent?.prototype === heap.getPrototype("Object") &&
      type.getProperties().some(isHidden);
    object.isInstance = found !== undefined;
    object.isList = type.isIntersection() && type.types.some(isListType);
    object.isRecord = isRecordType(type);
    if (found === undefined) object.primitiveTypes = listPrimitiveTypes(type);
    assumePlain();
    if (found !== undefined) {
      options.addAssumption(
        `${path.split(/[.[]/)[0]} holds a ${checker.typeToString(type)} itself, not an instance of a class that extends it`,
      );
    }
    const fields = listPrivateFields(found);
    for (const method of found?.listMethods() ?? []) {
      object.properties.set(method.name, method.property);
    }
    const symbolIndex = checker
      .getIndexInfosOfType(type)
      .find((info) => (info.keyType.flags & ts.TypeFlags.ESSymbolLike) !== 0);
    if (symbolIndex !== undefined) {
      object.properties.set(
        Symbol.isConcatSpreadable,
        createDataProperty(
          open(
            checker.getNullableType(symbolIndex.type, ts.TypeFlags.Undefined),
            getFieldPath(path, Symbol.isConcatSpreadable),
          ),
        ),
      );
    }
    fill(object, path, (place) => {
      const filled = new Set<MemberKey>();
      for (const property of type.getProperties()) {
        const isSpreadableKey = isSpreadable(property);
        const isAccessor = (property.flags & ts.SymbolFlags.Accessor) !== 0;
        if (isAccessor && (found !== undefined || !isSpreadableKey)) continue;
        if (found !== undefined && (property.flags & ts.SymbolFlags.Method) !== 0) continue;
        const declared = property.valueDeclaration;
        const written =
          declared !== undefined && "name" in declared && ts.isPropertyDeclaration(declared)
            ? declared.name
            : undefined;
        const field = fields.find(
          (inner) => written !== undefined && isSameNode(inner.node.name, written),
        );
        if (written !== undefined && ts.isPrivateIdentifier(written) && field === undefined)
          continue;
        const key = isSpreadableKey ? Symbol.isConcatSpreadable : (field?.key ?? property.name);
        if (!isSpreadableKey && property.name.startsWith("__@")) continue;
        const constant = field && readConstantField(field);
        if (constant !== undefined) {
          filled.add(key);
          object.properties.set(key, createDataProperty(constant));
          continue;
        }
        const fieldPath =
          field === undefined ? getFieldPath(place, key) : getPrivatePath(place, field, fields);
        filled.add(key);
        refill(object, key, createField(property, fieldPath), fieldPath);
      }
      for (const field of fields) {
        if (filled.has(field.key)) continue;
        const value =
          readConstantField(field) ?? heap.createOpaque(getPrivatePath(place, field, fields));
        object.properties.set(field.key, createDataProperty(value));
      }
    });
    return object;
  };

  const openUnion = (type: ts.UnionType, path: string): Stored => {
    const groups = new Map<string, ts.Type[]>();
    for (const member of type.types) {
      const kind = isBooleanType(member)
        ? "boolean"
        : isNumberType(member)
          ? "number"
          : isStringType(member)
            ? "string"
            : checker.typeToString(member);
      groups.set(kind, [...(groups.get(kind) ?? []), member]);
    }
    const kinds = [...groups];
    return createChoice((choice) => {
      const picked =
        kinds.find(
          (kind, index) =>
            index === kinds.length - 1 ||
            heap.test(heap.getUnknown(`${path} is a ${kind[0]}`, `${path}_is_${kind[0]}`)),
        ) ?? kinds[0];
      if (["boolean", "number", "string"].includes(picked[0])) {
        return heap.resolve(openPrimitive(picked[1], path));
      }
      return heap.resolve(openMember(picked[1][0], path, choice));
    });
  };

  const openPrimitive = (members: readonly ts.Type[], path: string): Stored => {
    const type = members[0];
    const literals = members.flatMap((member) =>
      member.isStringLiteral() || member.isNumberLiteral() ? [member.value] : [],
    );
    if (literals.length === 1 && members.length === 1) return literals[0];
    if (members.length === 1 && (type.flags & ts.TypeFlags.BooleanLiteral) !== 0) {
      return checker.typeToString(type) === "true";
    }
    if ((type.flags & ts.TypeFlags.BigIntLike) !== 0)
      throw heap.refuse(`a read of ${path}, a bigint`);
    const isNumber = isNumberType(type);
    if (isNumber) options.addAssumption("every number is an integer");
    const domains = members.map((member) => getDomain(checker, member, heap.node));
    const isBoolean = isBooleanType(type);
    const domain = isBoolean && domains.length > 1 ? "BOOLEAN" : domains.join(" \\cup ");
    const value = new Symbolic(
      isNumber ? "number" : isBoolean ? "boolean" : "string",
      simple(options.createParameter(path, domain)),
    );
    return literals.length < members.length
      ? value
      : createChoice(
          () =>
            literals.slice(1).find((literal) => heap.test(heap.equals(value, literal))) ??
            literals[0],
        );
  };

  const openAny = (type: ts.Type, path: string, choice: Choice) => {
    const isKind = (kind: string) =>
      heap.test(heap.getUnknown(`${path} is a ${kind}`, `${path}_is_${kind}`));
    if (isKind("plain object")) return openObject(type, path, choice);
    if (isKind("list")) return openArray(type, path, choice);
    if ((type.flags & ts.TypeFlags.NonPrimitive) !== 0) {
      return heap.createFitting(path, isOtherObject);
    }
    const primitive = [
      checker.getStringType(),
      checker.getNumberType(),
      checker.getBooleanType(),
    ].find((inner) => isKind(checker.typeToString(inner)));
    return primitive === undefined
      ? heap.createFitting(path, isOtherValue)
      : heap.resolve(openMember(primitive, path, undefined));
  };

  const openMember = (type: ts.Type, path: string, choice: Choice | undefined): Stored => {
    if ((type.flags & ts.TypeFlags.Undefined) !== 0) return undefined;
    if ((type.flags & ts.TypeFlags.Null) !== 0) return null;
    if ((type.flags & UNKNOWN_FLAGS) !== 0) return heap.createGiven(path);
    if ((type.flags & ts.TypeFlags.Instantiable) !== 0) {
      const constraint = checker.getBaseConstraintOfType(type);
      return constraint === undefined || constraint === type
        ? heap.createGiven(path)
        : open(constraint, path);
    }
    if (isBooleanType(type) || isNumberType(type) || isStringType(type)) {
      return openPrimitive(type.isUnion() ? type.types : [type], path);
    }
    if (type.isIntersection()) {
      const primitive = type.types.find(
        (member) => isBooleanType(member) || isNumberType(member) || isStringType(member),
      );
      if (primitive !== undefined) return openPrimitive([primitive], path);
    }
    if (type.getCallSignatures().length > 0) {
      const pick = (chosen: Choice) =>
        findSameFunction(type, path, chosen.isEarlier) ?? openFunction(type, path);
      const isSharing = hasFields(type) || listOfOtherKind(type).some(isOfOpenKind);
      if (!isSharing) return openFunction(type, path);
      return choice === undefined ? createChoice(pick) : pick(choice);
    }
    if (checker.isTupleType(type)) {
      if (choice !== undefined) return openTuple(type, path, choice);
      const isMaybeShared =
        listCandidates(type, path, "Array").length > 0 ||
        (heap.isAskingTwins && known.some((other) => isMaybeTwin(type, other.object)));
      return isMaybeShared
        ? createChoice((chosen) => openTuple(type, path, chosen))
        : openTuple(type, path);
    }
    const pick = (chosen: Choice) => {
      if (checker.isArrayType(type)) return openArray(type, path, chosen);
      return isEmpty(type) ? openAny(type, path, chosen) : openObject(type, path, chosen);
    };
    return choice === undefined ? createChoice(pick) : pick(choice);
  };

  const open = (type: ts.Type, path: string): Stored =>
    type.isUnion() && !isBooleanType(type) && !isNumberType(type) && !isStringType(type)
      ? openUnion(type, path)
      : openMember(type, path, undefined);

  return {
    open,
    isOfType,
    openGiven,
    createBase,
    getElementType,
    getType: (object: JsObject) => functionTypes.get(object),
    isMaybeSame,
    isOfOtherClass: (object: JsObject, argument: JsObject) =>
      argument.isInstance &&
      listTypes(argument)
        .flatMap((type) => type.getProperties())
        .some((property) => isOfOtherOwner(object, property)) &&
      !options.isCasting(),
    isOutOfReach: (object: JsObject) => object.isInstance && listTypes(object).some(isOutOfReach),
    isMaybeOfClass: (object: JsObject, declaration: ts.ClassLikeDeclaration) =>
      isOfOpenKind(object) &&
      options.isReachable(declaration) &&
      listTypes(object).every(
        (type) => !types.isApart(checker.getTypeAtLocation(declaration), type),
      ),
    isMaybeHost: (argument: JsObject, host: JsObject) =>
      listTypes(argument).every((type) => hostTypes.isOfType(host, type)),
    noteLength: (object: JsObject) => {
      const length = object.properties.get("length");
      if (length?.kind === "data") noteStarting(object, "length", length);
    },
    hasStartingLength: (object: JsObject) => findStartingLength(object) !== undefined,
    requireListLength,
    reopen,
    assumePlain,
    isRemoved: (object: JsObject, key: Key) => removedKeys.get(object)?.has(key) === true,
    noteRemoved: (object: JsObject, key: Key) => {
      removedKeys.set(object, (removedKeys.get(object) ?? new Set()).add(key));
    },
    isIndexed: (object: JsObject, key: Key) => indexedKeys.get(object)?.has(key) === true,
    declareShared,
    shareMember,
    reset: () => {
      known = [];
      openings = [];
      functionTypes = new Map();
      startingFields = new Map();
      startingLengths = new Map();
      sharedTypes = new Map();
      declaredKeys = new Map();
      indexedKeys = new Map();
      removedKeys = new Map();
      hasReopened = false;
    },
  };
};
