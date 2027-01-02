import type ts from "@typescript/typescript6";
import type { Heap } from "./heap";
import { UNKNOWN_TEXT } from "./text-parts";
import {
  type KnownMember,
  TextKey,
  getOrderedKeys,
  isPrimitive,
  JsObject,
  listParts,
  PrivateName,
  type Binding,
  type Closure,
  type JsValue,
  type Member,
  type MemberKey,
  type Property,
  type Stored,
} from "./values";

const MOST_NESTED = 100;

type Copies = Map<JsObject | Binding, { index: number; copy: JsObject | Binding }>;

export type Snapshots = ReturnType<typeof createSnapshots>;

/** Copies values of the state whole, each with a text that no other value has. */
export const createSnapshots = (heap: Heap) => {
  const symbols = new Map<symbol, string>();

  const getSymbolText = (symbol: symbol) => {
    const known = symbols.get(symbol) ?? `@${symbols.size}`;
    symbols.set(symbol, known);
    return known;
  };

  const getKeyText = (key: KnownMember) =>
    key instanceof PrivateName
      ? `${key.text}@${key.id}`
      : typeof key === "symbol"
        ? getSymbolText(key)
        : /^[\w$]+$/.test(key)
          ? key
          : getText(key);

  const getText = (value: Exclude<JsValue, JsObject>) => {
    if (typeof value === "string") return `'${value.replace(/[\\']/g, "\\$&")}'`;
    if (typeof value === "symbol") return getSymbolText(value);
    if (typeof value === "bigint") return `${value}n`;
    return Object.is(value, -0) ? "-0" : String(value);
  };

  const isNamed = (object: JsObject) => heap.isOld(object) || object.host !== undefined;

  const files = new Map<string, Map<string, number>>();
  let fileCount = 0;

  const getNodeText = (node: ts.Node) => {
    const file = node.getSourceFile();
    const texts = files.get(file.fileName) ?? new Map<string, number>();
    files.set(file.fileName, texts);
    if (!texts.has(file.text)) texts.set(file.text, fileCount++);
    return `${texts.get(file.text)}:${node.pos}`;
  };

  const copyClosure = (object: JsObject, closure: Closure, depth: number, copies: Copies) => {
    const added: Binding[] = [];
    const references: string[] = [];
    const bindings = closure.bindings.map((binding) => {
      const known = copies.get(binding);
      if (known !== undefined && !(known.copy instanceof JsObject)) {
        references.push(`${binding.name}^${known.index}`);
        return known.copy;
      }
      const copied = heap.createBinding(binding.name, binding.kind);
      copied.isInitialized = binding.isInitialized;
      copies.set(binding, { index: copies.size, copy: copied });
      added.push(binding);
      return copied;
    });
    const created = closure.create(bindings);
    copies.set(object, { index: copies.size, copy: created.value });
    const parts = added.map((binding) => {
      const value = copy(binding.value, depth + 1, copies);
      const copied = bindings[closure.bindings.indexOf(binding)];
      copied.value = value.value;
      return `${binding.name}=${binding.isInitialized ? value.text : "?"}`;
    });
    const receiver = copy(closure.receiver, depth + 1, copies);
    created.setReceiver(receiver.value);
    const body = [...references, ...parts, `this=${receiver.text}`].join();
    return { target: created.value, text: `${getNodeText(closure.node)}<${body}>` };
  };

  const copyProperty = (
    property: Property,
    depth: number,
    copies: Copies,
  ): { text: string; copy: Property } => {
    const isWritable = property.kind === "accessor" || property.isWritable;
    const flags = `${property.isEnumerable ? "" : "e"}${property.isConfigurable ? "" : "c"}${isWritable ? "" : "w"}`;
    if (property.kind === "accessor") {
      const get = copy(property.get, depth, copies);
      const set = copy(property.set, depth, copies);
      return {
        text: `${flags}(${get.text},${set.text})`,
        copy: {
          ...property,
          get: get.value instanceof JsObject ? get.value : undefined,
          set: set.value instanceof JsObject ? set.value : undefined,
        },
      };
    }
    const value = copy(property.value, depth, copies);
    return {
      text: flags === "" ? value.text : `${flags}:${value.text}`,
      copy: { ...property, value: value.value },
    };
  };

  const getClassText = (object: JsObject, prototype: Member) => {
    const className = object.className;
    const isPlain =
      (className === "Object" || className === "Array") &&
      object.prototype === heap.getPrototype(className);
    return isPlain ? "" : `${className}/${prototype.text.replace(/^#/, "")}`;
  };

  const requireCopyable = (object: JsObject) => {
    if (object.proxy !== undefined) throw heap.refuse("a proxy in the state");
    if (object.unknownKeys !== undefined) {
      throw heap.refuse(`a copy of ${object.unknownKeys.source} in the state`);
    }
    if (object.call !== undefined && object.getClosure === undefined)
      throw heap.refuse("a function that a step makes in the state");
    if (object.mapped !== undefined) throw heap.refuse("a function's arguments in the state");
    if (object.typed !== undefined && object.typed.owner !== object) {
      throw heap.refuse("a view of another typed array in the state");
    }
    if (object.bytes !== undefined) throw heap.refuse("an ArrayBuffer or a DataView in the state");
  };

  const copyContents = (object: JsObject, target: JsObject, depth: number, copies: Copies) => {
    const keys: MemberKey[] = getOrderedKeys({ properties: object.properties, typed: undefined });
    for (const key of object.properties.keys()) if (key instanceof PrivateName) keys.push(key);
    const isList = object.className === "Array";
    target.properties = new Map();
    const parts: string[] = [];
    for (const key of keys) {
      if (key instanceof TextKey) throw heap.refuseValue(UNKNOWN_TEXT);
      const property = object.properties.get(key);
      if (property === undefined) continue;
      const copied = copyProperty(property, depth + 1, copies);
      target.properties.set(key, copied.copy);
      parts.push(`${getKeyText(key)}:${copied.text}`);
    }
    if (object.entries !== undefined) {
      const entries = new Map<JsValue, JsValue>();
      for (const [key, value] of object.entries) {
        const copiedKey = copy(key, depth + 1, copies);
        const copiedValue = object.className.endsWith("Set")
          ? copiedKey
          : copy(value, depth + 1, copies);
        entries.set(copiedKey.value, copiedValue.value);
        parts.push(`${copiedKey.text}=>${copiedValue.text}`);
      }
      target.entries = entries;
    }
    if (object.typed !== undefined) {
      const elements = object.typed.elements.slice();
      if (target.typed === undefined) target.typed = { elements, owner: target };
      else target.typed.elements.set(elements);
      parts.push(`${elements.constructor.name} ${elements.join()}`);
    }
    if (object.className === "Date") {
      target.time = object.time;
      parts.push(String(object.time));
    }
    if (object.primitive !== undefined) {
      const primitive = copy(object.primitive, depth + 1, copies);
      target.primitive = primitive.value;
      parts.push(primitive.text);
    }
    if (object.pattern !== undefined) {
      target.pattern = object.pattern;
      parts.push(String(object.pattern));
    }
    target.isExtensible = object.isExtensible;
    const prototype = copy(object.prototype, depth + 1, copies);
    target.prototype = prototype.value instanceof JsObject ? prototype.value : null;
    const body = parts.join();
    return `${getClassText(object, prototype)}${object.isExtensible ? "" : "!"}${isList ? `[${body}]` : `{${body}}`}`;
  };

  const copy = (stored: Stored, depth: number, copies: Copies): Member => {
    const resolved = heap.resolve(stored);
    const value =
      resolved instanceof JsObject || isPrimitive(resolved) ? resolved : heap.toConcrete(resolved);
    if (!(value instanceof JsObject)) return { text: getText(value), value };
    if (isNamed(value)) return { text: `#${value.id}`, value };
    const known = copies.get(value);
    if (known !== undefined && known.copy instanceof JsObject) {
      return { text: `^${known.index}`, value: known.copy };
    }
    requireCopyable(value);
    if (depth > MOST_NESTED) throw heap.refuse("a value of the state that nests so deep");
    if (value.getClosure !== undefined) {
      const closure = copyClosure(value, value.getClosure(), depth, copies);
      closure.target.isCopy = true;
      const contents = copyContents(value, closure.target, depth, copies);
      return { text: `${closure.text}${contents}`, value: closure.target };
    }
    const target = heap.createObject(value.className, value.prototype);
    target.isCopy = true;
    copies.set(value, { index: copies.size, copy: target });
    return { text: copyContents(value, target, depth, copies), value: target };
  };

  const createLister = () => {
    const reached = new Set<JsObject | Binding>();
    const named = new Set<JsObject>();
    const visit = (value: Stored) => {
      const resolved = heap.resolve(value);
      if (!(resolved instanceof JsObject) || reached.has(resolved)) return;
      if (isNamed(resolved)) {
        named.add(resolved);
        return;
      }
      reached.add(resolved);
      visitContents(resolved);
    };
    const visitContents = (object: JsObject) => {
      for (const part of listParts(object)) visit(part);
      if (isNamed(object) || object.getClosure === undefined) return;
      const closure = object.getClosure();
      visit(closure.receiver);
      for (const binding of closure.bindings) {
        if (reached.has(binding)) continue;
        reached.add(binding);
        visit(binding.value);
      }
    };
    return { reached, named, visit, visitContents };
  };

  const list = (stored: Stored) => {
    const lister = createLister();
    lister.visit(stored);
    return lister;
  };

  const listWithin = (object: JsObject) => {
    const lister = createLister();
    lister.visitContents(object);
    return lister;
  };

  return {
    copyValue: (stored: Stored) => copy(stored, 0, new Map()),
    copyContents: (object: JsObject, target: JsObject) =>
      copyContents(object, target, 0, new Map([[object, { index: 0, copy: target }]])),
    listObjects: (stored: Stored) => list(stored).reached,
    listContents: (object: JsObject) => listWithin(object).reached,
    listNamed: (stored: Stored) => list(stored).named,
    listNamedContents: (object: JsObject) => listWithin(object).named,
  };
};
