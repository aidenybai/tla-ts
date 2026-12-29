import ts from "@typescript/typescript6";
import { getDomain, isBooleanType, isNumberType, isStringType } from "../proof-domains";
import { simple } from "../proof-values";
import { isLibraryNode } from "./class-members";
import type { Heap } from "./heap";
import {
  Choice,
  createDataProperty,
  JsObject,
  Symbolic,
  type ArrayBase,
  type JsValue,
  type MemberKey,
  type Stored,
} from "./values";

interface Known {
  object: JsObject;
  type: ts.Type;
}

export interface FoundClass {
  created: JsObject;
  listFields: () => readonly MemberKey[];
}

export interface OpenedValuesOptions {
  heap: Heap;
  checker: ts.TypeChecker;
  findClass: (declaration: ts.ClassLikeDeclaration) => FoundClass | undefined;
  createParameter: (path: string, domain: string) => string;
  callOpened: (callee: JsObject, receiver: JsValue, args: readonly JsValue[]) => JsValue;
  addAssumption: (text: string) => void;
  areTypesTrue: () => boolean;
  /** The module's objects that this run compares with the value at a path. */
  compared: (path: string) => ReadonlySet<JsObject>;
  /** Starts the proof again with one more such object. */
  compare: (path: string, object: JsObject) => never;
}

export type OpenedValues = ReturnType<typeof createOpenedValues>;

const UNKNOWN_FLAGS =
  ts.TypeFlags.Any |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.Never |
  ts.TypeFlags.Void |
  ts.TypeFlags.ESSymbolLike;

const getHidingClass = (property: ts.Symbol) => {
  const declaration = property.valueDeclaration;
  if (declaration === undefined) return undefined;
  const owner = ts.isParameter(declaration) ? declaration.parent.parent : declaration.parent;
  const isHidden =
    (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.NonPublicAccessibilityModifier) !==
      0 ||
    (ts.isClassElement(declaration) &&
      declaration.name !== undefined &&
      ts.isPrivateIdentifier(declaration.name));
  return isHidden && ts.isClassLike(owner) ? owner : undefined;
};

export const createChoice = (pick: (choice: Choice) => JsValue) => {
  const choice: Choice = new Choice(() => ({ text: "", value: pick(choice) }));
  return choice;
};

/** Makes values of which a proof knows only the type, part by part as a run reads them. */
export const createOpenedValues = (options: OpenedValuesOptions) => {
  const heap = options.heap;
  const checker = options.checker;
  let known: Known[] = [];
  let types = new Map<JsObject, ts.Type>();

  const isComparable = (left: ts.Type, right: ts.Type) =>
    checker.isTypeAssignableTo(left, right) || checker.isTypeAssignableTo(right, left);

  const hasField = (object: JsObject | null, name: string): boolean =>
    object !== null && (object.properties.has(name) || hasField(object.prototype, name));

  const hasDeclaredFields = (object: JsObject, type: ts.Type) =>
    (object.className === "Array" && checker.isArrayLikeType(type)) ||
    type
      .getProperties()
      .every(
        (property) =>
          (property.flags & ts.SymbolFlags.Optional) !== 0 ||
          property.name.startsWith("__") ||
          getHidingClass(property) !== undefined ||
          (object.className === "Array" && property.name === "length") ||
          hasField(object, property.name),
      );

  const isInstance = (object: JsObject, prototype: JsObject): boolean =>
    object.prototype !== null &&
    (object.prototype === prototype || isInstance(object.prototype, prototype));

  const hasPrivateMembers = (object: JsObject, type: ts.Type) =>
    type.getProperties().every((property) => {
      const hidingClass = getHidingClass(property);
      if (hidingClass === undefined) return true;
      const found = options.findClass(hidingClass);
      const prototype = found?.created.properties.get("prototype");
      return (
        prototype?.kind !== "data" ||
        !(prototype.value instanceof JsObject) ||
        isInstance(object, prototype.value)
      );
    });

  const hasOtherLiteral = (constant: JsObject, type: ts.Type) =>
    heap.isLocked(constant) &&
    type.getProperties().some((property) => {
      const field = constant.properties.get(property.name);
      if (field?.kind !== "data" || !["string", "number"].includes(typeof field.value))
        return false;
      const fieldType = checker.getTypeOfSymbol(property);
      return (fieldType.isUnion() ? fieldType.types : [fieldType]).every(
        (member) =>
          (member.isStringLiteral() || member.isNumberLiteral()) && member.value !== field.value,
      );
    });

  const isPossible = (object: JsObject, type: ts.Type) =>
    (hasDeclaredFields(object, type) &&
      hasPrivateMembers(object, type) &&
      !hasOtherLiteral(object, type)) ||
    !options.areTypesTrue();

  const isModuleObject = (object: JsObject) =>
    !heap.isBuiltin(object) &&
    object.host === undefined &&
    object.call === undefined &&
    heap.loaded.includes(object);

  const findAlias = (
    type: ts.Type,
    path: string,
    choice: Choice,
    others: readonly JsObject[],
    className: "Object" | "Array",
  ) => {
    const candidates = [
      ...known.flatMap((other) =>
        isComparable(type, other.type) && other.object.className === className
          ? [other.object]
          : [],
      ),
      ...[...others, ...options.compared(path)].filter(
        (other) =>
          other.opened === undefined && other.call === undefined && isPossible(other, type),
      ),
    ];
    const alias = [...new Set(candidates)].find((object) =>
      heap.test(heap.getUnknown(`${path} is ${heap.getLabel(object)}`, `${path}_isShared`)),
    );
    if (alias !== undefined && choice.isEarlier && heap.isWritten(alias)) {
      throw heap.refuse(
        `a read of ${path} from an earlier state, which may be an object that the call changed: read that part inside pre`,
      );
    }
    return alias;
  };

  const openFunction = (type: ts.Type, path: string) => {
    const opened: JsObject = heap.createFunction(
      path,
      0,
      (receiver, args) => options.callOpened(opened, receiver, args),
      () => [],
    );
    opened.opened = path;
    types.set(opened, type);
    return opened;
  };

  const createBase = (elementType: ts.Type | undefined, path: string): ArrayBase => {
    const elements = new Map<string, Stored>();
    return {
      id: heap.createId(),
      length: simple(options.createParameter(`${path}.length`, "Nat")),
      removed: 0,
      added: [],
      elements,
      readElement: (index) => {
        const text = heap.getLabel(index);
        const found = elements.get(text);
        if (found !== undefined || elements.has(text)) return found;
        const element =
          elementType === undefined
            ? heap.createOpaque(`${path}[${text}]`)
            : open(elementType, `${path}[${text}]`);
        elements.set(text, element);
        return element;
      },
    };
  };

  const getElementType = (type: ts.Type) => checker.getIndexTypeOfType(type, ts.IndexKind.Number);

  const register = (object: JsObject, type: ts.Type, path: string, others: readonly JsObject[]) => {
    object.opened = path;
    const compared = options.compared(path);
    object.isToldApart = (held) =>
      others.includes(held) ||
      compared.has(held) ||
      (isModuleObject(held) && (!isPossible(held, type) || options.compare(path, held)));
    known.push({ object, type });
    return object;
  };

  const openArray = (type: ts.Type, path: string, choice: Choice, others: readonly JsObject[]) => {
    const alias = findAlias(type, path, choice, others, "Array");
    if (alias !== undefined) return alias;
    const array = heap.createArray([]);
    array.base = createBase(getElementType(type), path);
    return register(array, type, path, others);
  };

  const openObject = (type: ts.Type, path: string, choice: Choice, others: readonly JsObject[]) => {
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
    const alias = findAlias(type, path, choice, others, "Object");
    if (alias !== undefined) return alias;
    const object = heap.createObject("Object", parent ?? heap.getPrototype("Object"));
    register(object, type, path, others);
    object.isKnownClass = found !== undefined;
    options.addAssumption(
      "an object has the fields that its type declares, as plain properties, and no object of a module is an argument",
    );
    if (found !== undefined) {
      options.addAssumption(
        `${path.split(/[.[]/)[0]} holds a ${checker.typeToString(type)} itself, not an instance of a class that extends it`,
      );
    }
    const keys = found?.listFields() ?? [];
    for (const property of type.getProperties()) {
      if ((property.flags & ts.SymbolFlags.Accessor) !== 0) continue;
      if (found !== undefined && (property.flags & ts.SymbolFlags.Method) !== 0) continue;
      const declared = property.valueDeclaration;
      const written =
        declared !== undefined && "name" in declared && ts.isPropertyDeclaration(declared)
          ? declared.name
          : undefined;
      const name =
        written !== undefined && ts.isPrivateIdentifier(written) ? written.text : property.name;
      const key = keys.find((inner) => typeof inner === "object" && inner.text === name);
      if (written !== undefined && ts.isPrivateIdentifier(written) && key === undefined) continue;
      if (key === undefined && name.startsWith("__@")) continue;
      const fieldType = checker.getTypeOfSymbol(property);
      const isOptional = (property.flags & ts.SymbolFlags.Optional) !== 0;
      object.properties.set(
        key ?? name,
        createDataProperty(
          open(
            isOptional ? checker.getNullableType(fieldType, ts.TypeFlags.Undefined) : fieldType,
            `${path}.${name}`,
          ),
        ),
      );
    }
    return object;
  };

  const openUnion = (type: ts.UnionType, path: string, others: readonly JsObject[]): Stored => {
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
      return heap.resolve(openMember(picked[1][0], path, choice, others));
    });
  };

  const openPrimitive = (members: readonly ts.Type[], path: string): Stored => {
    const type = members[0];
    const literals = members.flatMap((member) =>
      member.isStringLiteral() || member.isNumberLiteral() ? [member.value] : [],
    );
    if (literals.length === 1 && members.length === 1) return literals[0];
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

  const openMember = (
    type: ts.Type,
    path: string,
    choice: Choice | undefined,
    others: readonly JsObject[],
  ): Stored => {
    if ((type.flags & ts.TypeFlags.Undefined) !== 0) return undefined;
    if ((type.flags & ts.TypeFlags.Null) !== 0) return null;
    if ((type.flags & UNKNOWN_FLAGS) !== 0) return heap.createOpaque(path);
    if ((type.flags & ts.TypeFlags.Instantiable) !== 0) {
      const constraint = checker.getBaseConstraintOfType(type);
      return constraint === undefined || constraint === type
        ? heap.createOpaque(path)
        : open(constraint, path, others);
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
    if (type.getCallSignatures().length > 0) return openFunction(type, path);
    if (checker.isTupleType(type)) {
      const members = type.getProperties().filter((property) => /^\d+$/.test(property.name));
      const array = heap.createArray(members.map(() => undefined));
      for (const member of members) {
        array.properties.set(
          member.name,
          createDataProperty(open(checker.getTypeOfSymbol(member), `${path}[${member.name}]`)),
        );
      }
      return array;
    }
    const pick = (chosen: Choice) =>
      checker.isArrayType(type)
        ? openArray(type, path, chosen, others)
        : openObject(type, path, chosen, others);
    return choice === undefined ? createChoice(pick) : pick(choice);
  };

  const open = (type: ts.Type, path: string, others: readonly JsObject[] = []): Stored =>
    type.isUnion() && !isBooleanType(type) && !isNumberType(type) && !isStringType(type)
      ? openUnion(type, path, others)
      : openMember(type, path, undefined, others);

  return {
    open,
    isModuleObject,
    createBase,
    getElementType,
    getType: (object: JsObject) => types.get(object),
    reset: () => {
      known = [];
      types = new Map();
    },
  };
};
