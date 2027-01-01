import { isUint8Array } from "../../realm-checks";
import type { Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import { iterate } from "./iteration";
import {
  isBigArray,
  JsObject,
  setElements,
  type JsValue,
  type TypedArray,
  type TypedParts,
} from "./values";

interface TypedArrayClass {
  readonly name: string;
  readonly prototype: object;
  readonly BYTES_PER_ELEMENT: number;
  new (length: number): TypedArray;
  new (buffer: ArrayBufferLike, offset?: number, length?: number): TypedArray;
}

const CLASSES: readonly TypedArrayClass[] = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
];

const SHARED = [
  "forEach",
  "some",
  "every",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "reduce",
  "reduceRight",
  "includes",
  "indexOf",
  "lastIndexOf",
  "join",
  "at",
  "keys",
  "values",
  "entries",
  "reverse",
];

const ATOMIC_WRITES = [
  "add",
  "and",
  "compareExchange",
  "exchange",
  "or",
  "store",
  "sub",
  "xor",
] as const;

const BUFFERS = [
  ["ArrayBuffer", ArrayBuffer],
  ["SharedArrayBuffer", SharedArrayBuffer],
] as const;
const BUFFER_NAMES: readonly string[] = BUFFERS.map((entry) => entry[0]);

export type TypedArrays = ReturnType<typeof addTypedArrays>;

/** Adds the typed arrays, whose elements are numbers that the state doesn't change. */
export const addTypedArrays = (heap: Heap, globals: JsObject, tools: Tools) => {
  const abstract = heap.getHosted(Object.getPrototypeOf(Uint8Array), "TypedArray");
  const common = heap.getHosted(
    Object.getPrototypeOf(Uint8Array.prototype),
    "TypedArray's prototype",
  );

  const requireTyped = (value: JsValue): TypedParts => {
    if (value instanceof JsObject && value.typed !== undefined) return value.typed;
    throw heap.createError("TypeError", "this is not a typed array.");
  };

  const requireBytes = (value: JsValue, classNames: readonly string[]): TypedParts => {
    if (value instanceof JsObject && classNames.includes(value.className)) {
      const bytes = value.bytes?.typed;
      if (bytes !== undefined) return bytes;
    }
    throw heap.createError("TypeError", `The value is not one of ${classNames.join()}`);
  };

  const create = (
    elements: TypedArray,
    owner?: JsObject,
    prototype: object = Object.getPrototypeOf(elements),
  ) => {
    const created = heap.createObject("TypedArray", heap.getHosted(prototype, "a typed array"));
    created.typed = { elements, owner: owner ?? created };
    return created;
  };

  const toInput = (value: JsValue) =>
    heap.toConcrete(
      heap.toPrimitive(value, "number"),
      "a typed array of values that depend on the state",
    );

  const toOrder = (value: JsValue) => {
    const order = toInput(value);
    if (typeof order === "symbol" || typeof order === "bigint") {
      throw heap.createError("TypeError", "Cannot convert the value to a number");
    }
    return Number(order);
  };

  const listElements = (source: JsValue) =>
    source instanceof JsObject && source.typed !== undefined
      ? [...source.typed.elements]
      : heap.get(source, Symbol.iterator) === undefined
        ? tools.list(source)
        : [...iterate(heap, source)];

  const requireSameContent = (elements: TypedArray, source: JsValue) => {
    if (!(source instanceof JsObject) || source.typed === undefined) return;
    if (isBigArray(source.typed.elements) !== isBigArray(elements)) {
      throw heap.createError("TypeError", "Cannot mix BigInt and other types");
    }
  };

  const getClass = (constructor: JsValue) => {
    const found = CLASSES.find(
      (inner) => constructor instanceof JsObject && constructor.host === inner,
    );
    if (found === undefined) throw heap.refuse("a typed array of a class of the program's own");
    return found;
  };

  const createFilled = (
    typedClass: TypedArrayClass,
    values: readonly JsValue[],
    convert = (value: JsValue, _index: number) => value,
  ) => {
    const elements = tools.runHost(typedClass.name, () => new typedClass(values.length));
    for (const [index, value] of values.entries()) {
      elements[index] = heap.toElement(elements, convert(value, index));
    }
    return create(elements);
  };

  tools.addMethods(abstract, {
    of: (receiver, args) => createFilled(getClass(receiver), args),
    from: (receiver, args) => {
      const typedClass = getClass(receiver);
      if (args[1] !== undefined) tools.requireFunction(args[1]);
      return createFilled(typedClass, listElements(args[0]), (value, index) =>
        args[1] === undefined ? value : heap.call(args[1], args[2], [value, index]),
      );
    },
  });

  tools.addAccessor(common, "length", (receiver) => requireTyped(receiver).elements.length);
  tools.addAccessor(common, "byteLength", (receiver) => requireTyped(receiver).elements.byteLength);
  tools.addAccessor(common, "byteOffset", (receiver) => requireTyped(receiver).elements.byteOffset);
  tools.addAccessor(common, Symbol.toStringTag, (receiver) =>
    receiver instanceof JsObject ? receiver.typed?.elements[Symbol.toStringTag] : undefined,
  );
  const arrays = heap.getPrototype("Array");
  for (const name of SHARED) {
    const method = tools.requireFunction(heap.get(arrays, name));
    heap.defineHidden(
      common,
      name,
      heap.createFunction(name, 0, (receiver, args) => {
        requireTyped(receiver);
        return heap.call(method, receiver, args);
      }),
    );
  }
  heap.defineHidden(common, "toString", heap.get(arrays, "toString"));
  heap.defineHidden(common, Symbol.iterator, heap.get(common, "values"));

  const getRange = (args: readonly JsValue[]): [number, number | undefined] => [
    tools.toCount(args[0], 0),
    args[1] === undefined ? undefined : tools.toCount(args[1], 0),
  ];

  tools.addMethods(common, {
    slice: (receiver, args) => {
      const [start, end] = getRange(args);
      return create(requireTyped(receiver).elements.slice(start, end));
    },
    subarray: (receiver, args) => {
      const typed = requireTyped(receiver);
      const [start, end] = getRange(args);
      return create(typed.elements.subarray(start, end), typed.owner);
    },
    set: (receiver, args) => {
      const typed = requireTyped(receiver);
      const offset = tools.toCount(args[1], 0);
      if (offset < 0) throw heap.createError("RangeError", "offset is out of bounds");
      requireSameContent(typed.elements, args[0]);
      const source = args[0];
      const length = tools.getLength(source);
      if (offset + length > typed.elements.length) {
        throw heap.createError("RangeError", "offset is out of bounds");
      }
      if (source instanceof JsObject && source.typed !== undefined) {
        heap.touch(typed.owner);
        setElements(typed.elements, source.typed.elements, offset);
        return undefined;
      }
      for (let index = 0; index < length; index++) {
        heap.set(receiver, String(offset + index), heap.get(source, String(index)));
      }
      return undefined;
    },
    fill: (receiver, args) => {
      const typed = requireTyped(receiver);
      const value = heap.toElement(typed.elements, args[0]);
      const [start, end] = getRange(args.slice(1));
      heap.touch(typed.owner);
      Reflect.apply(typed.elements.fill, typed.elements, [value, start, end]);
      return receiver;
    },
    map: (receiver, args) => {
      const mapped = create(requireTyped(receiver).elements.slice());
      const callback = tools.requireFunction(args[0]);
      const length = tools.getLength(mapped);
      for (let index = 0; index < length; index++) {
        const value = heap.get(receiver, String(index));
        heap.set(mapped, String(index), heap.call(callback, args[1], [value, index, receiver]));
      }
      return mapped;
    },
    sort: (receiver, args) => {
      const typed = requireTyped(receiver);
      if (args[0] === undefined) {
        heap.touch(typed.owner);
        typed.elements.sort();
        return receiver;
      }
      const compare = tools.requireFunction(args[0]);
      const sorted = typed.elements
        .slice()
        .sort((left: number | bigint, right: number | bigint) =>
          toOrder(heap.call(compare, undefined, [left, right])),
        );
      heap.touch(typed.owner);
      setElements(typed.elements, sorted);
      return receiver;
    },
  });

  for (const typedClass of CLASSES) {
    const constructor = heap.getHosted(typedClass, typedClass.name);
    constructor.call = (_receiver, args, newTarget) => {
      if (newTarget === undefined) {
        throw heap.createError("TypeError", `Constructor ${typedClass.name} requires 'new'`);
      }
      getClass(newTarget);
      const source = args[0];
      if (!(source instanceof JsObject)) {
        const length = tools.toCount(source, 0);
        return create(tools.runHost(typedClass.name, () => new typedClass(length)));
      }
      if (source.host !== undefined) throw heap.refuse(`a typed array over the host's buffer`);
      if (BUFFER_NAMES.includes(source.className)) {
        const bytes = requireBytes(source, BUFFER_NAMES);
        const [offset, length] = getRange(args.slice(1));
        return create(
          tools.runHost(
            typedClass.name,
            () => new typedClass(bytes.elements.buffer, offset, length),
          ),
          bytes.owner,
        );
      }
      requireSameContent(new typedClass(0), source);
      return createFilled(typedClass, listElements(source));
    };
    for (const object of [constructor, heap.getHosted(typedClass.prototype, typedClass.name)]) {
      heap.defineHidden(object, "BYTES_PER_ELEMENT", typedClass.BYTES_PER_ELEMENT);
    }
    heap.defineHidden(globals, typedClass.name, constructor);
  }

  for (const [name, bufferClass] of BUFFERS) {
    const constructor = heap.getHosted(bufferClass, name);
    const prototype = heap.getHosted(bufferClass.prototype, `${name}'s prototype`);
    const createBuffer = (buffer: ArrayBufferLike) => {
      const created = heap.createObject(name, prototype);
      created.bytes = create(new Uint8Array(buffer));
      return created;
    };
    constructor.call = (_receiver, args, newTarget) => {
      if (newTarget === undefined) {
        throw heap.createError("TypeError", `Constructor ${name} requires 'new'`);
      }
      if (newTarget !== constructor) {
        throw heap.refuse(`a buffer of a class that extends ${name}`);
      }
      if (args[1] !== undefined) throw heap.refuse(`a buffer of ${name} that can grow`);
      const length = tools.toCount(args[0], 0);
      return createBuffer(tools.runHost(name, () => new bufferClass(length)));
    };
    tools.addAccessor(
      prototype,
      "byteLength",
      (receiver) => requireBytes(receiver, [name]).elements.byteLength,
    );
    tools.addMethods(prototype, {
      slice: (receiver, args) => {
        const bytes = requireBytes(receiver, [name]).elements;
        const [start, end] = getRange(args);
        return createBuffer(bytes.buffer.slice(start, end));
      },
    });
    heap.defineHidden(globals, name, constructor);
  }
  tools.addMethods(heap.getHosted(ArrayBuffer, "ArrayBuffer"), {
    isView: (_receiver, args) =>
      args[0] instanceof JsObject &&
      (args[0].typed !== undefined || args[0].className === "DataView"),
  });

  const views = heap.getHosted(DataView, "DataView");
  const viewsPrototype = heap.getHosted(DataView.prototype, "DataView's prototype");
  views.call = (_receiver, args, newTarget) => {
    if (newTarget === undefined) {
      throw heap.createError("TypeError", "Constructor DataView requires 'new'");
    }
    if (newTarget !== views) throw heap.refuse("a DataView of a class of the program's own");
    const bytes = requireBytes(args[0], BUFFER_NAMES);
    const [offset, length] = getRange(args.slice(1));
    const host = tools.runHost(
      "DataView",
      () => new DataView(bytes.elements.buffer, offset, length),
    );
    const view = heap.createObject("DataView", viewsPrototype);
    view.bytes = create(new Uint8Array(host.buffer, host.byteOffset, host.byteLength), bytes.owner);
    return view;
  };
  for (const name of ["byteLength", "byteOffset"] as const) {
    tools.addAccessor(
      viewsPrototype,
      name,
      (receiver) => requireBytes(receiver, ["DataView"]).elements[name],
    );
  }
  for (const name of Object.getOwnPropertyNames(DataView.prototype)) {
    if (!/^[gs]et[A-Z]/.test(name)) continue;
    const method: unknown = Reflect.get(DataView.prototype, name);
    if (typeof method !== "function") continue;
    heap.defineHidden(
      viewsPrototype,
      name,
      heap.createFunction(name, method.length, (receiver, args) => {
        const bytes = requireBytes(receiver, ["DataView"]);
        const elements = bytes.elements;
        const inputs = args.map((value) =>
          heap.toConcrete(
            heap.toPrimitive(value, "number"),
            "a DataView of values that depend on the state",
          ),
        );
        if (name.startsWith("set")) heap.touch(bytes.owner);
        const view = new DataView(elements.buffer, elements.byteOffset, elements.byteLength);
        return tools.fromHost(tools.runHost(name, () => Reflect.apply(method, view, inputs)));
      }),
    );
  }
  heap.defineHidden(globals, "DataView", views);

  const atomics = heap.getHosted(Atomics, "Atomics");
  const readAtom = (args: readonly JsValue[], isWaitable = false) => {
    const typed = requireTyped(args[0]);
    const elements = typed.elements;
    const isAllowed = isWaitable
      ? elements instanceof Int32Array || elements instanceof BigInt64Array
      : !(
          elements instanceof Uint8ClampedArray ||
          elements instanceof Float32Array ||
          elements instanceof Float64Array
        );
    if (!isAllowed) {
      throw heap.createError("TypeError", "Atomics can't use an array of this kind");
    }
    const index = Math.trunc(toOrder(args[1])) || 0;
    const value = tools.runHost("load", () =>
      Reflect.apply(Atomics.load, Atomics, [typed.elements, index]),
    );
    return { typed, index, value };
  };
  tools.addMethods(atomics, {
    load: (_receiver, args) => tools.fromHost(readAtom(args).value),
    notify: (_receiver, args) => {
      const atom = readAtom(args, true);
      const count = args[2] === undefined ? undefined : toOrder(args[2]);
      return tools.runHost("notify", () =>
        Reflect.apply(Atomics.notify, Atomics, [atom.typed.elements, atom.index, count]),
      );
    },
  });
  for (const name of ATOMIC_WRITES) {
    const method = Atomics[name];
    heap.defineHidden(
      atomics,
      name,
      heap.createFunction(name, method.length, (_receiver, args) => {
        const atom = readAtom(args);
        const inputs = args
          .slice(2, method.length)
          .map((value) => heap.toElement(atom.typed.elements, value));
        heap.touch(atom.typed.owner);
        return tools.fromHost(
          tools.runHost(name, () =>
            Reflect.apply(method, Atomics, [atom.typed.elements, atom.index, ...inputs]),
          ),
        );
      }),
    );
  }

  const createCopy = (bytes: Uint8Array) =>
    create(new Uint8Array(bytes), undefined, Object.getPrototypeOf(bytes));

  const addBuffers = () => {
    const constructor = heap.getHosted(Buffer, "Buffer");
    const prototype = heap.getHosted(Buffer.prototype, "Buffer's prototype");
    const readResult = (value: unknown) =>
      isUint8Array(value) ? createCopy(value) : tools.fromHost(value);
    for (const name of ["from", "alloc", "concat", "byteLength", "compare", "isEncoding"]) {
      const method: unknown = Reflect.get(Buffer, name);
      if (typeof method !== "function") continue;
      heap.defineHidden(
        constructor,
        name,
        heap.createFunction(name, method.length, (_receiver, args) => {
          const inputs = args.map((value) => tools.toHost(value));
          return readResult(tools.runHost(name, () => Reflect.apply(method, Buffer, inputs)));
        }),
      );
    }
    tools.addMethods(constructor, {
      isBuffer: (_receiver, args) =>
        args[0] instanceof JsObject &&
        args[0].typed !== undefined &&
        args[0].prototype === prototype,
    });
    for (const name of Object.getOwnPropertyNames(Buffer.prototype)) {
      const method: unknown = Object.getOwnPropertyDescriptor(Buffer.prototype, name)?.value;
      if (typeof method !== "function" || /^constructor$|locale/i.test(name)) continue;
      heap.defineHidden(
        prototype,
        name,
        heap.createFunction(name, method.length, (receiver, args) => {
          if (!(receiver instanceof JsObject) || receiver.typed === undefined) {
            throw heap.refuse(`a call of Buffer's ${name} on another value`);
          }
          const typed = receiver.typed;
          const elements = typed.elements;
          const inputs = args.map((value) => tools.toHost(value));
          const view = Buffer.from(elements.buffer, elements.byteOffset, elements.byteLength);
          heap.touch(typed.owner);
          const result: unknown = tools.runHost(name, () => Reflect.apply(method, view, inputs));
          if (result === view) return receiver;
          return isUint8Array(result) && result.buffer === elements.buffer
            ? create(
                new Uint8Array(result.buffer, result.byteOffset, result.length),
                typed.owner,
                Buffer.prototype,
              )
            : readResult(result);
        }),
      );
    }
  };
  if ("Buffer" in globalThis) addBuffers();

  return { createCopy };
};
