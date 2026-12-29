import { getChildren, type Expression } from "./ast";
import type { CheckOptions } from "./check";
import { getField } from "./endless-counter";
import type { Environment } from "./evaluate";
import { mapChildren } from "./instances";
import { isPlainObject, matchesElements, matchesValue } from "./observed-values";
import { numberFromRecord, unitsToString } from "./step-engine/native-values";
import { getConfigDefinition } from "./search";
import { foldNames } from "./typescript/spec/library";
import { getSequenceElements, type Value } from "./values";

const PROGRAM_VALUES = foldNames(String.raw`---- MODULE ProgramValues ----
EXTENDS Integers, Sequences, FiniteSets, TLC, ESNumber, ESRuntime, ProgramCode
RECURSIVE Typed(_, _, _)
Typed(s, v, depth) ==
  LET unknown(text) == [type |-> "unknown", value |-> text] IN
  CASE IsRandomValue(v) -> unknown("a number from Math.random")
    [] IsClock(v) -> unknown("a time from the clock")
    [] IsTaskNumber(v) -> unknown("the number that React's scheduler gives a task")
    [] depth > 64 -> unknown("an object that nests more than 64 levels")
    [] v.type = "symbol" -> unknown("a symbol")
    [] v.type = "bigint" -> [type |-> "bigint", value |-> BigIntToString(v.value, 10)]
    [] v.type = "object" ->
         LET o == O(s, v)
             data(k) == LET value == o.props[PropBucket(k)][k].value IN IF value = Absent THEN unknown("an accessor") ELSE Typed(s, value, depth + 1)
             held(entries) == SelectSeq(entries, LAMBDA e : e # Empty)
         IN CASE \E i \in DOMAIN o.privs : o.privs[i].kind = "field" -> unknown("an object with a private field")
              [] o.class = "array" ->
                   LET key(i) == Str(NumToString(NumFromInt(i - 1)))
                   IN [type |-> "array", value |-> [i \in 1..NumToInt(o.props[PropBucket(SV("length"))][SV("length")].value.value) |->
                        IF HasProp(o, key(i)) THEN data(key(i)) ELSE [type |-> "undefined"]]]
              [] o.class = "set" ->
                   LET elements == held(o.slots.setData)
                   IN [type |-> "set", value |-> [i \in DOMAIN elements |-> Typed(s, elements[i], depth + 1)]]
              [] o.class = "map" ->
                   LET entries == held(o.slots.mapData)
                   IN [type |-> "map", value |-> [i \in DOMAIN entries |-> <<Typed(s, entries[i].key, depth + 1), Typed(s, entries[i].value, depth + 1)>>]]
              [] o.class \in {"function", "builtin", "bound"} -> unknown("a function")
              [] o.class = "date" -> unknown("a Date")
              [] o.class = "regexp" -> unknown("a RegExp")
              [] o.class \in {"ordinary", "error", "arguments"} ->
                   LET keys == SelectSeq(OwnKeysOf(o), LAMBDA k : IsString(k) /\ o.props[PropBucket(k)][k].enumerable = True)
                   IN [type |-> "object", value |-> [i \in DOMAIN keys |-> <<keys[i], data(keys[i])>>]]
              [] OTHER -> unknown("an object of class " \o o.class)
    [] OTHER -> v
TypedValue(s, v) == Typed(s, v, 0)
TypedBinding(s, name) == LET v == BindingValue(s, name) IN IF IsAbrupt(v) THEN [type |-> "undefined"] ELSE Typed(v.s, Val(v), 0)
====`);

const renameOperators = (
  expression: Expression,
  names: ReadonlyMap<string, string>,
): Expression => {
  const mapped = mapChildren(expression, (child) => renameOperators(child, names));
  if (mapped.kind === "Identifier") {
    return { ...mapped, name: names.get(mapped.name) ?? mapped.name };
  }
  return mapped.kind === "Apply" || mapped.kind === "OperatorReference"
    ? { ...mapped, operator: names.get(mapped.operator) ?? mapped.operator }
    : mapped;
};

/** The options that check a compiled TypeScript model with the module of its typed values. */
export const addProgramValues = <Options extends CheckOptions>(
  options: Options,
  source: string,
): Options => ({
  ...options,
  source: source.replace(/^EXTENDS .*$/mu, (line) => `${line}, ProgramValues`),
  loadModule: (name: string) =>
    name === "ProgramValues" ? PROGRAM_VALUES : options.loadModule?.(name),
});

/** The alias of a TypeScript model, with the type of each value that a variable of the program holds. */
export const createTypedAlias = (alias: string, environment: Environment): Expression => {
  const names = new Map([
    ["ShownBinding@ProgramCode", "TypedBinding@ProgramValues"],
    ["ShownValue@ProgramCode", "TypedValue@ProgramValues"],
  ]);
  const body = getConfigDefinition("alias", alias, environment).body;
  for (const child of getChildren(body)) {
    const definition = child.kind === "Identifier" && environment.definitions.get(child.name);
    if (!definition) continue;
    const name = `Typed${child.name}`;
    environment.definitions.set(name, {
      ...definition,
      name,
      body: renameOperators(definition.body, names),
    });
    names.set(child.name, name);
  }
  return renameOperators(body, names);
};

const getElements = (value: Value | undefined) =>
  (value === undefined ? undefined : getSequenceElements(value)) ?? [];

const getUnits = (value: Value) => unitsToString(getField(value, "value") ?? "");

const getNumber = (value: Value) => numberFromRecord(getField(value, "value") ?? "");

const getPropertyName = (key: Value) => {
  const type = getField(key, "type");
  if (type === "string" || type === "bigint") return getUnits(key);
  if (type === "number") return String(getNumber(key));
  if (type === "boolean") return String(getField(key, "value"));
  return type === "null" || type === "undefined" ? type : undefined;
};

/** What the first part of a program's value is that no recorded value matches, such as "a Date". */
export const findIncomparable = (value: Value | undefined): string | undefined => {
  const held = getField(value, "value");
  const type = getField(value, "type");
  if (type === "unknown") return typeof held === "string" ? held : undefined;
  const parts = getElements(held);
  const isKeyed = type === "map" || type === "object";
  if (!isKeyed && type !== "array" && type !== "set") return undefined;
  for (const part of isKeyed ? parts.flatMap(getElements) : parts) {
    const found = findIncomparable(part);
    if (found !== undefined) return found;
  }
  return undefined;
};

const matchesProperties = (observed: Record<string, unknown>, entries: Value[][]) => {
  const names = entries.map((entry) => getPropertyName(entry[0]));
  return (
    entries.every((entry, index) => {
      const name = names[index];
      return (
        name !== undefined &&
        matchesProgramValue(Object.hasOwn(observed, name) ? observed[name] : undefined, entry[1])
      );
    }) &&
    Object.entries(observed).every((entry) => entry[1] === undefined || names.includes(entry[0]))
  );
};

const matchesEntries = (observed: ReadonlyMap<unknown, unknown>, entries: Value[][]) =>
  observed.size === entries.length &&
  entries.every((entry) =>
    Array.from(observed).some(
      (held) => matchesProgramValue(held[0], entry[0]) && matchesProgramValue(held[1], entry[1]),
    ),
  );

/** Whether real code recorded the value that a program holds, or the TLA+ value of a variable that tla-ts adds, such as event. */
export const matchesProgramValue = (observed: unknown, value: Value): boolean => {
  const elements = () => getElements(getField(value, "value"));
  const entries = () => elements().map(getElements);
  switch (getField(value, "type")) {
    case undefined:
      return (
        !(isPlainObject(observed) && getSequenceElements(value) !== undefined) &&
        matchesValue(observed, value)
      );
    case "undefined":
      return observed === undefined;
    case "null":
      return observed === null;
    case "boolean":
      return observed === getField(value, "value");
    case "number":
      return (
        observed === getNumber(value) || (Number.isNaN(observed) && Number.isNaN(getNumber(value)))
      );
    case "bigint":
      return typeof observed === "bigint" && String(observed) === getUnits(value);
    case "string":
      return observed === getUnits(value);
    case "array":
      return (
        Array.isArray(observed) &&
        observed.length === elements().length &&
        elements().every((element, index) => matchesProgramValue(observed[index], element))
      );
    case "set":
      return (
        (Array.isArray(observed) || observed instanceof Set) &&
        matchesElements([...observed], elements(), matchesProgramValue)
      );
    case "map":
    case "object":
      return observed instanceof Map
        ? matchesEntries(observed, entries())
        : isPlainObject(observed) && matchesProperties(observed, entries());
    default:
      return false;
  }
};
