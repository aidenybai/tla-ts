import { getPresent } from "../../get-present";
import {
  createField,
  getField,
  getFunction,
  getList,
  getNumber,
  getString,
} from "../../step-engine/heap";
import {
  createRecord,
  createSet,
  createSortedFunction,
  createTuple,
  decodeCodeUnits,
  setRecordFields,
  stringToUnits,
  type Value,
} from "../../values";
import type { RuntimeRealm } from "./realm";

type PropertyName = string | number;

type GetValue = (name: string) => Value;

type NamesByOwner = ReadonlyMap<string, ReadonlySet<PropertyName>>;

const withFields = (record: Value, fields: Record<string, Value>) => {
  const source = getFunction(record);
  return setRecordFields(
    source,
    source.domain.map((domainName, index) => {
      const name = getString(domainName);
      return Object.hasOwn(fields, name) ? fields[name] : source.range[index];
    }),
  );
};

const getEntry = (record: Value, name: string) => getPresent(getField(record, createField(name)));

const getPropertyName = (key: Value): PropertyName =>
  getEntry(key, "type") === "symbol"
    ? getNumber(getEntry(key, "id"))
    : decodeCodeUnits(getList(getEntry(key, "value")).map(getNumber));

const createHostRealm = (realm: RuntimeRealm, getValue: GetValue) => {
  const built = getValue("HostRealm");
  const symbol = getValue("SymIterator");
  const string = getEntry(getValue("TimerProperty"), "k");
  const createKey = (name: PropertyName) =>
    typeof name === "string"
      ? withFields(string, { value: stringToUnits(name) })
      : withFields(symbol, { id: name });
  const builtOrder = getList(getEntry(built, "keyOrders"))[0];
  return withFields(built, {
    globals: createSet(realm.moduleGlobals.map((global) => stringToUnits(global.name))),
    keyOrders: createTuple(
      realm.keyOrders.map((order) =>
        withFields(builtOrder, {
          name: order.owner,
          keys: createTuple(order.keys.map(createKey)),
        }),
      ),
    ),
    missingProperties: createTuple(
      realm.missingProperties.map((property) =>
        createTuple([property.owner, createKey(property.key)]),
      ),
    ),
    registeredSymbols: createTuple(
      realm.registeredSymbols.map((registered) =>
        createRecord([
          ["property", createTuple(["Symbol", createKey(registered.name)])],
          ["key", createKey(registered.key)],
          ["symbol", createKey(registered.id)],
        ]),
      ),
    ),
  });
};

const getMissingNames = (properties: RuntimeRealm["missingProperties"]): NamesByOwner => {
  const missing = new Map<string, Set<PropertyName>>();
  for (const property of properties) {
    const names = missing.get(property.owner) ?? new Set();
    missing.set(property.owner, names.add(property.key));
  }
  return missing;
};

const changeObject = (
  object: Value,
  missing: ReadonlySet<PropertyName> | undefined,
  order: readonly PropertyName[] | undefined,
) => {
  const isKept = (key: Value) => missing?.has(getPropertyName(key)) !== true;
  const props = getFunction(getEntry(object, "props"));
  const keys = new Map(
    getList(getEntry(object, "keys"))
      .filter(isKept)
      .map((key) => [getPropertyName(key), key]),
  );
  const names = new Set([...(order ?? []).filter((name) => keys.has(name)), ...keys.keys()]);
  return withFields(object, {
    props:
      missing === undefined
        ? props
        : setRecordFields(
            props,
            props.range.map((bucket) => {
              const descriptors = getFunction(bucket);
              return createSortedFunction(
                descriptors.domain.filter(isKept),
                descriptors.range.filter((_descriptor, index) => isKept(descriptors.domain[index])),
              );
            }),
          ),
    keys: createTuple([...names].map((name) => getPresent(keys.get(name)))),
  });
};

const createInitialState = (realm: RuntimeRealm, hostRealm: Value, getValue: GetValue) => {
  const registeredNames = new Set<PropertyName>(
    realm.registeredSymbols.map((symbol) => symbol.name),
  );
  const missing = getMissingNames(
    realm.missingProperties.filter(
      (property) => property.owner !== "Symbol" || !registeredNames.has(property.key),
    ),
  );
  const registered = getList(getEntry(hostRealm, "registeredSymbols"));
  const full = getValue("FullRealmState");
  const intrinsics = getEntry(full, "realm");
  const objects = getEntry(full, "objs");
  const pages = getList(getEntry(objects, "pages")).map((page) => [...getList(page)]);
  const pageSize = pages[0].length;
  const orders = new Map(realm.keyOrders.map((order) => [order.owner, order.keys]));
  for (const owner of new Set([...missing.keys(), ...orders.keys()])) {
    const index = getNumber(getEntry(intrinsics, owner)) - 1;
    const page = pages[Math.floor(index / pageSize)];
    page[index % pageSize] = changeObject(
      page[index % pageSize],
      missing.get(owner),
      orders.get(owner),
    );
  }
  const symbols = [...getList(getEntry(full, "syms"))];
  for (const symbol of registered)
    symbols[getNumber(getEntry(getEntry(symbol, "symbol"), "id")) - 1] = getEntry(symbol, "key");
  return withFields(full, {
    objs: withFields(objects, { pages: createTuple(pages.map(createTuple)) }),
    syms: createTuple(symbols),
    symbolRegistry: createTuple(
      registered.map((symbol) =>
        createRecord([
          ["key", getEntry(symbol, "key")],
          ["symbol", getEntry(symbol, "symbol")],
        ]),
      ),
    ),
  });
};

/** The prepared values that read HostRealm, as TLC would evaluate them for the realm. */
export const createRealmValues = (
  realm: RuntimeRealm,
  getValue: GetValue,
): ReadonlyMap<string, Value> => {
  const missing = getMissingNames(realm.missingProperties);
  const hostRealm = createHostRealm(realm, getValue);
  const contextProperties = getList(getValue("HostRealmProperties")).filter(
    (property) =>
      missing
        .get(getString(getEntry(property, "o")))
        ?.has(getPropertyName(getEntry(property, "k"))) !== true,
  );
  return new Map([
    ["HostRealm", hostRealm],
    ["ContextPropertyList", createTuple(contextProperties)],
    ["RealmProperties", createTuple([...contextProperties, getValue("TimerProperty")])],
    ["InitialState", createInitialState(realm, hostRealm, getValue)],
  ]);
};
