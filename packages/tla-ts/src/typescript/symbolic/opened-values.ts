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
  isResult: boolean;
}

export interface Source {
  /** The objects that the value may be, besides the ones that the proof has opened. */
  others: readonly JsObject[];
  /** Whether the value comes from a call that a contract stands for, and not from a caller. */
  isResult: boolean;
}

const GIVEN: Source = { others: [], isResult: false };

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
}

export type OpenedValues = ReturnType<typeof createOpenedValues>;

const UNKNOWN_FLAGS =
  ts.TypeFlags.Any |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.Never |
  ts.TypeFlags.Void |
  ts.TypeFlags.ESSymbolLike;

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

  const isContradicting = (type: ts.Type, constant: JsObject) =>
    heap.isLocked(constant) &&
    type.getProperties().some((property) => {
      if ((property.flags & ts.SymbolFlags.Optional) !== 0 || property.name.startsWith("__@")) {
        return false;
      }
      const field = constant.properties.get(property.name);
      if (field === undefined) return constant.prototype?.properties.has(property.name) !== true;
      if (field.kind !== "data" || !["string", "number"].includes(typeof field.value)) return false;
      const fieldType = checker.getTypeOfSymbol(property);
      return (fieldType.isUnion() ? fieldType.types : [fieldType]).every(
        (member) =>
          (member.isStringLiteral() || member.isNumberLiteral()) && member.value !== field.value,
      );
    });

  const findAlias = (
    type: ts.Type,
    path: string,
    choice: Choice,
    source: Source,
    className: "Object" | "Array",
    prototype: JsObject | null | undefined,
  ) => {
    const candidates = [
      ...known.flatMap((other) => (isComparable(type, other.type) ? [other.object] : [])),
      ...source.others.filter(
        (other) =>
          other.opened === undefined &&
          other.className === className &&
          (prototype === undefined || other.prototype === prototype),
      ),
    ].filter((object) => object.className === className && object.call === undefined);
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

  const createBase = (
    elementType: ts.Type | undefined,
    path: string,
    isResult: boolean,
  ): ArrayBase => {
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
            : open(elementType, `${path}[${text}]`, { others: [], isResult });
        elements.set(text, element);
        return element;
      },
    };
  };

  const getElementType = (type: ts.Type) => checker.getIndexTypeOfType(type, ts.IndexKind.Number);

  const register = (object: JsObject, type: ts.Type, path: string, isResult: boolean) => {
    object.opened = path;
    known.push({ object, type, isResult });
    return object;
  };

  const openArray = (type: ts.Type, path: string, choice: Choice, source: Source) => {
    const alias = findAlias(type, path, choice, source, "Array", undefined);
    if (alias !== undefined) return alias;
    const array = heap.createArray([]);
    array.base = createBase(getElementType(type), path, source.isResult);
    return register(array, type, path, source.isResult);
  };

  const openObject = (type: ts.Type, path: string, choice: Choice, source: Source) => {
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
    const alias = findAlias(type, path, choice, source, "Object", parent);
    if (alias !== undefined) return alias;
    const object = heap.createObject("Object", parent ?? heap.getPrototype("Object"));
    register(object, type, path, source.isResult);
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
            { others: [], isResult: source.isResult },
          ),
        ),
      );
    }
    return object;
  };

  const openUnion = (type: ts.UnionType, path: string, source: Source): Stored => {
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
      return heap.resolve(openMember(picked[1][0], path, choice, source));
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
    source: Source,
  ): Stored => {
    if ((type.flags & ts.TypeFlags.Undefined) !== 0) return undefined;
    if ((type.flags & ts.TypeFlags.Null) !== 0) return null;
    if ((type.flags & UNKNOWN_FLAGS) !== 0) return heap.createOpaque(path);
    if ((type.flags & ts.TypeFlags.Instantiable) !== 0) {
      const constraint = checker.getBaseConstraintOfType(type);
      return constraint === undefined || constraint === type
        ? heap.createOpaque(path)
        : open(constraint, path, source);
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
          createDataProperty(
            open(checker.getTypeOfSymbol(member), `${path}[${member.name}]`, {
              others: [],
              isResult: source.isResult,
            }),
          ),
        );
      }
      return array;
    }
    const pick = (chosen: Choice) =>
      checker.isArrayType(type)
        ? openArray(type, path, chosen, source)
        : openObject(type, path, chosen, source);
    return choice === undefined ? createChoice(pick) : pick(choice);
  };

  const open = (type: ts.Type, path: string, source: Source = GIVEN): Stored =>
    type.isUnion() && !isBooleanType(type) && !isNumberType(type) && !isStringType(type)
      ? openUnion(type, path, source)
      : openMember(type, path, undefined, source);

  return {
    open,
    createBase,
    getElementType,
    getType: (object: JsObject) => types.get(object),
    isMaybeGiven: (object: JsObject, constant: JsObject) =>
      !known.some(
        (other) =>
          other.object === object && (other.isResult || isContradicting(other.type, constant)),
      ),
    reset: () => {
      known = [];
      types = new Map();
    },
  };
};
