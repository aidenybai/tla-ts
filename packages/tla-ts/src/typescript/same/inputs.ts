import ts from "@typescript/typescript6";
import { TlaInvariantError, TlaComparisonError } from "../../errors";
import { getPresent } from "../../get-present";
import { isPlainKey } from "./interpret";
import type { Machine } from "./machine";
import type { Constant, Sort, Term } from "./terms";
import {
  chooseValue,
  type Item,
  type Origin,
  type Part,
  type Property,
  type Value,
} from "./values";

export type Lengths = { kind: "bounded"; most: number } | { kind: "unknown" };

export interface ElementSymbols {
  position: Term;
  symbols: readonly Term[];
}

export interface Input {
  given: readonly Value[];
  conditions: readonly Term[];
  symbols: ReadonlyMap<Term, readonly Constant[] | undefined>;
  elements: ReadonlyMap<string, ElementSymbols>;
}

type Place = Omit<Origin, "source">;

export interface ParameterInput {
  node: ts.ParameterDeclaration;
  type: ts.Type;
  canOmit: boolean;
  isNarrowed: boolean;
}

const getTypeName = (checker: ts.TypeChecker, type: ts.Type) => checker.typeToString(type);

export const createInput = (
  machine: Machine,
  checker: ts.TypeChecker,
  parameters: readonly ParameterInput[],
  lengths: Lengths,
  subject: string,
  isExact: boolean,
): Input => {
  const terms = machine.terms;
  const conditions: Term[] = [];
  const symbols = new Map<Term, readonly Constant[] | undefined>();
  const elements = new Map<string, ElementSymbols>();
  let sources = 0;

  const createSymbol = (sort: Sort, constants?: readonly Constant[]) => {
    const symbol = terms.createSymbol(sort);
    symbols.set(symbol, constants);
    if (constants !== undefined) {
      conditions.push(
        terms.or(
          ...constants.map((constant) =>
            terms.apply("equal", symbol, terms.literal(sort, constant)),
          ),
        ),
      );
    }
    return symbol;
  };

  const getUnsupported = (type: ts.Type): string | undefined => {
    if ((type.flags & ts.TypeFlags.Any) !== 0) return "any";
    if ((type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) === 0) {
      return getTypeName(checker, type);
    }
    const symbol = type.getSymbol();
    if (
      type.isIntersection() &&
      type.types.some((member) => !(member.flags & ts.TypeFlags.Object))
    ) {
      return getTypeName(checker, type);
    }
    const isPrimitiveAllowed = [
      checker.getStringType(),
      checker.getNumberType(),
      checker.getBooleanType(),
    ].some((primitive) => checker.isTypeAssignableTo(primitive, type));
    return isPrimitiveAllowed ||
      (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Class) !== 0) ||
      type.getCallSignatures().length > 0 ||
      type.getConstructSignatures().length > 0 ||
      checker.getPropertiesOfType(type).length === 0 ||
      checker.getIndexInfosOfType(type).length > 0
      ? getTypeName(checker, type)
      : undefined;
  };

  const create = (
    type: ts.Type,
    place: Place,
    node: ts.Node,
    outer: readonly ts.Type[],
    isPresentOnly = false,
  ): Value => {
    const createRefusal = (name: string) =>
      new TlaComparisonError(
        `${subject}: it doesn't model an argument of type ${outer.length === 0 ? name : `${getTypeName(checker, outer[0])}, which holds ${name},`} yet`,
        node,
      );

    const createArray = (array: ts.TypeReference, origin: Origin): Item => {
      const [element] = checker.getTypeArguments(array);
      const inner = [...outer, array];
      const parts: Part[] = [];
      if (lengths.kind === "unknown") {
        const path = `array ${origin.source}`;
        const before = new Set(symbols.keys());
        const position = terms.createSymbol("Num");
        const isNested = origin.index !== undefined;
        const value = isNested
          ? machine.UNDEFINED
          : create(element, { path: `${origin.path}[]`, index: position }, node, inner);
        parts.push(
          isNested
            ? { kind: "hidden", reason: "it doesn't model an array inside an array's element yet" }
            : { kind: "stream", path, elements: [{ guard: terms.TRUE, value }] },
        );
        if (!isNested) {
          elements.set(path, {
            position,
            symbols: [...symbols.keys()].filter((symbol) => !before.has(symbol)),
          });
        }
        return machine.addObject({ kind: "array", parts, origin, loopPath: undefined });
      }
      let guard = terms.TRUE;
      for (let index = 0; index < lengths.most; index++) {
        guard = terms.and(guard, createSymbol("Bool"));
        const path = `${origin.path}[${index}]`;
        parts.push({
          kind: "element",
          guard,
          value: create(element, { path, index: undefined }, node, inner),
        });
      }
      return machine.addObject({ kind: "array", parts, origin, loopPath: undefined });
    };

    const createTuple = (tuple: ts.TypeReference, origin: Origin): Item => {
      const target = tuple.target;
      const isFixed =
        "elementFlags" in target &&
        Array.isArray(target.elementFlags) &&
        target.elementFlags.every((flag) => flag === ts.ElementFlags.Required);
      if (!isFixed) throw createRefusal(getTypeName(checker, tuple));
      return machine.addObject({
        kind: "array",
        parts: checker.getTypeArguments(tuple).map((element, index) => ({
          kind: "element",
          guard: terms.TRUE,
          value: create(element, { path: `${origin.path}[${index}]`, index: origin.index }, node, [
            ...outer,
            tuple,
          ]),
        })),
        origin,
        loopPath: undefined,
      });
    };

    const createRecord = (record: ts.Type, origin: Origin): Item => {
      const properties = checker.getPropertiesOfType(record).map((property): Property => {
        const declared = checker.getTypeOfSymbolAtLocation(property, node);
        const isAccessor = (property.flags & ts.SymbolFlags.Accessor) !== 0;
        const isOptional = (property.flags & ts.SymbolFlags.Optional) !== 0;
        if (isAccessor || !isPlainKey(property.name))
          throw createRefusal(getTypeName(checker, record));
        return {
          key: property.name,
          present: isOptional ? createSymbol("Bool") : terms.TRUE,
          value: create(
            declared,
            { path: `${origin.path}.${JSON.stringify(property.name)}`, index: origin.index },
            node,
            [...outer, record],
            isOptional && isExact,
          ),
        };
      });
      return machine.addObject({ kind: "record", properties, origin, loopPath: undefined });
    };

    const createObject = (member: ts.Type): Item => {
      if (outer.includes(member)) throw createRefusal(getTypeName(checker, member));
      const origin: Origin = { ...place, source: sources++ };
      if (checker.isArrayType(member) && isReference(member)) return createArray(member, origin);
      if (checker.isTupleType(member) && isReference(member)) return createTuple(member, origin);
      const unsupported = getUnsupported(member);
      if (unsupported !== undefined) throw createRefusal(unsupported);
      return createRecord(member, origin);
    };

    const items: Item[] = [];
    const texts: string[] = [];
    const numbers: number[] = [];
    const booleans: boolean[] = [];
    const members = type.isUnion() ? type.types : [type];
    const undefinedTypes = members.filter((member) => member.flags & ts.TypeFlags.Undefined);
    const isUndefinedAbsent = isPresentOnly && undefinedTypes.length === 1;
    for (const member of members) {
      const flags = member.flags;
      const add = (item: Item) => {
        if (!items.some((other) => other.kind === item.kind)) items.push(item);
      };
      if (member.isStringLiteral()) texts.push(member.value);
      else if ((flags & ts.TypeFlags.EnumLike) !== 0)
        throw createRefusal(getTypeName(checker, type));
      else if (member.isNumberLiteral()) numbers.push(...listWithNegativeZero(member.value));
      else if ((flags & ts.TypeFlags.BooleanLiteral) !== 0) {
        booleans.push(getTypeName(checker, member) === "true");
      } else if ((flags & ts.TypeFlags.Undefined) !== 0) {
        if (!isUndefinedAbsent) add({ kind: "undefined" });
      } else if ((flags & ts.TypeFlags.Null) !== 0) add({ kind: "null" });
      else if ((flags & ts.TypeFlags.String) !== 0) {
        add({ kind: "string", term: createSymbol("String") });
      } else if ((flags & ts.TypeFlags.Number) !== 0) {
        add({ kind: "number", term: createSymbol("Num") });
      } else items.push(createObject(member));
    }
    if (texts.length > 0) items.push({ kind: "string", term: createLiterals("String", texts) });
    if (numbers.length > 0) items.push({ kind: "number", term: createLiterals("Num", numbers) });
    if (booleans.length > 0) {
      items.push({
        kind: "boolean",
        term: booleans.length > 1 ? createSymbol("Bool") : terms.literal("Bool", booleans[0]),
      });
    }
    if (items.length === 0) throw createRefusal(getTypeName(checker, type));
    let rest = terms.TRUE;
    return items.map((item, index) => {
      if (index === items.length - 1) return { guard: rest, item };
      const isChosen = createSymbol("Bool");
      const guard = terms.and(rest, isChosen);
      rest = terms.and(rest, terms.not(isChosen));
      return { guard, item };
    });
  };

  const createLiterals = (sort: Sort, constants: readonly Constant[]) =>
    constants.length === 1 ? terms.literal(sort, constants[0]) : createSymbol(sort, constants);

  const given = parameters.map((parameter, position): Value => {
    const place = { path: `${position}`, index: undefined };
    const value = create(parameter.type, place, parameter.node, []);
    return parameter.canOmit && !value.some((entry) => entry.item.kind === "undefined")
      ? chooseValue(terms, createSymbol("Bool"), machine.UNDEFINED, value)
      : value;
  });
  return { given, conditions, symbols, elements };
};

const isReference = (type: ts.Type): type is ts.TypeReference => "target" in type;

const listWithNegativeZero = (value: number) => (value === 0 ? [0, -0] : [value]);

export const getConcrete = (
  machine: Machine,
  value: Value,
  evaluate: (term: Term) => Constant,
  made: Map<number, unknown>,
): unknown => {
  const item = getPresent(value.find((entry) => evaluate(entry.guard) === true)).item;
  if ("term" in item) return evaluate(item.term);
  if (item.kind === "null") return null;
  if (item.kind !== "reference") return undefined;
  if (made.has(item.id)) return made.get(item.id);
  const object = machine.getObject(item.id);
  if (object.kind === "array") {
    const list: unknown[] = [];
    made.set(item.id, list);
    for (const part of object.parts) {
      if (part.kind === "element" && evaluate(part.guard) === true) {
        list.push(getConcrete(machine, part.value, evaluate, made));
      }
    }
    return list;
  }
  if (object.kind === "error") throw new TlaInvariantError("An argument is never an error");
  const record: Record<string, unknown> = {};
  made.set(item.id, record);
  for (const property of object.properties) {
    if (evaluate(property.present) === true) {
      record[property.key] = getConcrete(machine, property.value, evaluate, made);
    }
  }
  return record;
};
