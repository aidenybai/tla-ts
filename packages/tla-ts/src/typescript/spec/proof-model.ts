import type ts from "@typescript/typescript6";
import {
  applyFunction,
  findSortedIndex,
  getSequenceElements,
  updateFunction,
  type Value,
} from "../../values";
import { readEntry } from "./proof-heap-runs";
import { readArrayProperties, setLength } from "./proof-arrays";
import { NAMED_BUCKET } from "./proof-sequences";
import {
  createElements,
  createScalar,
  getInteger,
  getShape,
  getVariableParts,
  type Shape,
  type ShapedParts,
} from "./proof-shapes";
import { addSymbol, isSameValue, type Interval, type Symbols } from "./proof-symbols";
import { getRecordField, isFunction } from "./proof-terms";

type PlaceContent = "scalar" | "elements" | "properties";

/** A part of the spec's state that a step can change, to which a proof gives a variable. */
export interface ModelPlace {
  variable: string;
  shape: Shape;
  /** Whether the state holds a number or a boolean at path, a sequence of elements, or the properties of an array object. */
  content: PlaceContent;
  path: Value[];
}

/** The states that a proof takes the spec to have: base with any values at places. */
export interface Model {
  base: Value;
  places: readonly ModelPlace[];
}

/** The top-level variables of one of the program's files, with their types. */
export interface ProgramModule {
  checker: ts.TypeChecker;
  variables: ReadonlyMap<string, ts.Type>;
}

/** What a state holds at a place. */
export interface PlaceValue {
  /** The integer, the truth or the sequence of elements. */
  value: Value;
  /** Whether the integer is below 0, as the state says it. */
  sign: Value | undefined;
}

interface PlaceSearch {
  objects: Value;
  checker: ts.TypeChecker;
  seen: Uint8Array;
  places: ModelPlace[];
}

const PAGE_SIZE = 256;
const PLACE = "JsPlace";

const getEntryPath = (field: string, index: number): Value[] => [
  field,
  "pages",
  Math.floor((index - 1) / PAGE_SIZE) + 1,
  ((index - 1) % PAGE_SIZE) + 1,
];

const findField = (value: Value, key: Value) =>
  isFunction(value) && findSortedIndex(value.domain, key) >= 0
    ? applyFunction(value, key)
    : undefined;

const findAt = (value: Value, path: readonly Value[]) =>
  path.reduce<Value | undefined>(
    (inner, key) => (inner === undefined ? undefined : findField(inner, key)),
    value,
  );

const readUnits = (units: Value | undefined) =>
  String.fromCharCode(
    ...((units === undefined ? undefined : getSequenceElements(units)) ?? []).map(Number),
  );

const addPlace = (search: PlaceSearch, name: string, place: Omit<ModelPlace, "variable">) => {
  search.places.push({
    ...place,
    variable: `jsM${search.places.length + 1}_${name.replaceAll(/\W/g, "_")}`,
  });
};

const visitObject = (search: PlaceSearch, name: string, type: ts.Type, id: number) => {
  if (search.seen[id] === 1) return;
  search.seen[id] = 1;
  const object = readEntry(search.objects, id);
  const path = getEntryPath("objs", id);
  const shape = getShape(type, search.checker);
  const kind = getRecordField(object, "class");
  if (shape?.kind === "array" && kind === "array") {
    addPlace(search, name, { shape, content: "properties", path: [...path, "props"] });
  } else if (shape?.kind === "set" && kind === "set") {
    addPlace(search, name, { shape, content: "elements", path: [...path, "slots", "setData"] });
  } else if (kind === "ordinary") {
    const named = findAt(object, ["props", NAMED_BUCKET]);
    for (const key of named !== undefined && isFunction(named) ? named.domain : []) {
      const property = readUnits(getRecordField(key, "value"));
      const symbol = type.getProperty(property);
      const value = findAt(object, ["props", NAMED_BUCKET, key, "value"]);
      if (symbol === undefined || value === undefined) continue;
      visitValue(search, {
        name: `${name}_${property}`,
        type: search.checker.getTypeOfSymbol(symbol),
        value,
        path: [...path, "props", NAMED_BUCKET, key, "value"],
        isMutable: true,
      });
    }
  }
};

interface PlacedValue {
  name: string;
  type: ts.Type;
  value: Value;
  path: Value[];
  isMutable: boolean;
}

const visitValue = (search: PlaceSearch, placed: PlacedValue) => {
  if (getRecordField(placed.value, "type") === "object") {
    visitObject(search, placed.name, placed.type, Number(getRecordField(placed.value, "id")));
    return;
  }
  const shape = getShape(placed.type, search.checker);
  if (placed.isMutable && (shape?.kind === "integer" || shape?.kind === "boolean")) {
    addPlace(search, placed.name, { shape, content: "scalar", path: placed.path });
  }
};

const findModule = (names: ReadonlySet<string>, modules: readonly ProgramModule[]) =>
  modules
    .filter((module) => [...module.variables.keys()].every((name) => names.has(name)))
    .reduce<ProgramModule | undefined>(
      (best, module) =>
        best === undefined || module.variables.size > best.variables.size ? module : best,
      undefined,
    );

const findHeapPlaces = (
  base: Value,
  environments: Value,
  modules: readonly ProgramModule[],
): ModelPlace[] => {
  const places: ModelPlace[] = [];
  const objects = applyFunction(base, "objs");
  const seen = new Uint8Array(Number(applyFunction(objects, "size")) + 1);
  const unread = modules.filter((module) => module.variables.size > 0);
  const size = Number(applyFunction(environments, "size"));
  for (let index = 1; index <= size; index++) {
    const environment = readEntry(environments, index);
    const bindings = getRecordField(environment, "b");
    if (bindings === undefined || !isFunction(bindings)) continue;
    const keys = bindings.domain.filter(
      (key) => findAt(bindings, [key, "value", "type"]) !== "import",
    );
    const module = findModule(new Set(keys.map(readUnits)), unread);
    if (module === undefined) continue;
    unread.splice(unread.indexOf(module), 1);
    const search = {
      objects,
      checker: module.checker,
      seen,
      places,
    };
    for (const key of keys) {
      const name = readUnits(key);
      const type = module.variables.get(name);
      const binding = applyFunction(bindings, key);
      if (type === undefined) continue;
      visitValue(search, {
        name,
        type,
        value: applyFunction(binding, "value"),
        path: [...getEntryPath("envs", index), "b", key, "value"],
        isMutable: applyFunction(binding, "mutable") === true,
      });
    }
  }
  return places;
};

/** The states of a spec that starts in base, or undefined where a proof can't name each of its values. */
export const findModel = (base: Value, modules: readonly ProgramModule[]): Model | undefined => {
  const environments = getRecordField(base, "envs");
  if (environments !== undefined && getRecordField(base, "objs") !== undefined) {
    return { base, places: findHeapPlaces(base, environments, modules) };
  }
  const names = isFunction(base) ? base.domain.filter((key) => typeof key === "string") : [];
  const module = modules.find((inner) => names.every((name) => inner.variables.has(name)));
  const places = names.flatMap((name, index): ModelPlace[] => {
    const type = module?.variables.get(name);
    const shape =
      module === undefined || type === undefined ? undefined : getShape(type, module.checker);
    if (shape === undefined) return [];
    const isList = shape.kind === "array" || shape.kind === "set";
    return [
      {
        variable: `jsM${index + 1}_${name}`,
        shape,
        content: isList ? "elements" : "scalar",
        path: isList ? [name, "elems"] : [name],
      },
    ];
  });
  return places.length === 0 || places.length < names.length ? undefined : { base, places };
};

const createContent = (symbols: Symbols, place: ModelPlace, before: Value): Value => {
  const shape = place.shape;
  if (shape.kind === "integer" || shape.kind === "boolean") {
    return createScalar(symbols, shape, place.variable);
  }
  const elements = createElements(symbols, shape.element, place.variable);
  return place.content === "elements"
    ? elements
    : addSymbol(symbols, {
        kind: "Properties",
        elements,
        named: setLength(symbols, applyFunction(before, NAMED_BUCKET), elements),
      });
};

/** The state of model whose places hold their variables. */
export const createModelState = (symbols: Symbols, model: Model) =>
  model.places.reduce(
    (state, place) =>
      updateFunction(state, place.path, 0, (before) => createContent(symbols, place, before)),
    model.base,
  );

/** What a proof takes of the variables of model. */
export const getModelParts = (model: Model, range: Interval): ShapedParts => {
  const parts = model.places.map((place) => getVariableParts(place.shape, place.variable, range));
  return {
    intervals: parts.flatMap((part) => part.intervals),
    facts: parts.flatMap((part) => part.facts),
  };
};

const readPlace = (symbols: Symbols, place: ModelPlace, state: Value): PlaceValue | undefined => {
  const content = findAt(state, place.path);
  if (content === undefined) return undefined;
  if (place.shape.kind === "integer") {
    const value = getInteger(content);
    const sign = findAt(content, ["value", "neg"]);
    return value === undefined ? undefined : { value, sign };
  }
  if (place.content !== "properties") {
    const value = place.shape.kind === "boolean" ? getRecordField(content, "value") : content;
    return value === undefined ? undefined : { value, sign: undefined };
  }
  const properties = readArrayProperties(symbols, content);
  if (properties === undefined) return undefined;
  const elements = properties.elements;
  const named = properties.named;
  return isFunction(named) &&
    named.domain.length === 1 &&
    isSameValue(symbols, named, setLength(symbols, named, elements))
    ? { value: elements, sign: undefined }
    : undefined;
};

/** What state holds at each place of model, where it holds what the model's base does at every other. */
export const readModelState = (
  symbols: Symbols,
  model: Model,
  state: Value,
): PlaceValue[] | undefined => {
  const values = model.places.flatMap((place) => readPlace(symbols, place, state) ?? []);
  if (values.length < model.places.length) return undefined;
  const clear = (whole: Value) =>
    model.places.reduce(
      (cleared, place) => updateFunction(cleared, place.path, 0, () => PLACE),
      whole,
    );
  return isSameValue(symbols, clear(state), clear(model.base)) ? values : undefined;
};
