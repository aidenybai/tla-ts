import { isUint8Array } from "../../realm-checks";
import type { Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import { iterate } from "./iteration";
import { JsObject, type JsValue, type TypedArray, type TypedParts } from "./values";

interface TypedArrayClass {
  readonly name: string;
  readonly prototype: object;
  readonly BYTES_PER_ELEMENT: number;
  new (length: number): TypedArray;
  new (elements: readonly number[]): TypedArray;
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
  "fill",
];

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
      heap.requireRead(value);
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

  const toElement = (value: JsValue) => {
    const primitive = heap.toConcrete(
      heap.toPrimitive(value, "number"),
      "a typed array of values that depend on the state",
    );
    if (typeof primitive === "symbol" || typeof primitive === "bigint") {
      throw heap.createError("TypeError", "Cannot convert the value to a number");
    }
    return Number(primitive);
  };

  const listElements = (source: JsValue) =>
    source instanceof JsObject && source.typed !== undefined
      ? Array.from(source.typed.elements)
      : heap.get(source, Symbol.iterator) === undefined
        ? tools.list(source)
        : [...iterate(heap, source)];

  const getClass = (constructor: JsValue) => {
    const found = CLASSES.find(
      (inner) => constructor instanceof JsObject && constructor.host === inner,
    );
    if (found === undefined) throw heap.refuse("a typed array of a class of the program's own");
    return found;
  };

  tools.addMethods(abstract, {
    of: (receiver, args) => {
      const typedClass = getClass(receiver);
      return create(new typedClass(args.map(toElement)));
    },
    from: (receiver, args) => {
      const typedClass = getClass(receiver);
      if (args[1] !== undefined) tools.requireFunction(args[1]);
      return create(
        new typedClass(
          listElements(args[0]).map((value, index) =>
            toElement(args[1] === undefined ? value : heap.call(args[1], args[2], [value, index])),
          ),
        ),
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

  const requireOwnClass = (receiver: JsValue) => {
    const typed = requireTyped(receiver);
    let holder = heap.getObject(receiver);
    while (holder.host === undefined) {
      if (holder.properties.has("constructor") || holder.prototype === null) {
        throw heap.refuse("a typed array with a constructor of its own");
      }
      holder = holder.prototype;
    }
    return typed;
  };

  const convertInOrder = (
    name: string,
    args: readonly JsValue[],
    run: (readers: readonly unknown[]) => unknown,
  ) => {
    const inputs: unknown[] = args.map(
      (value) =>
        value instanceof JsObject ||
        heap.toConcrete(value, `${name} of values that depend on the state`),
    );
    const readers = args.map((value, index) => {
      if (!(value instanceof JsObject)) return inputs[index];
      const convert = () => {
        const primitive = heap.toConcrete(
          heap.toPrimitive(value, "number"),
          `${name} of values that depend on the state`,
        );
        inputs[index] = { [Symbol.toPrimitive]: () => primitive };
        return primitive;
      };
      return { [Symbol.toPrimitive]: convert };
    });
    tools.runHost(name, () => run(readers));
    return inputs;
  };

  const getRange = (args: readonly JsValue[]): [number, number | undefined] => [
    tools.toCount(args[0], 0),
    args[1] === undefined ? undefined : tools.toCount(args[1], 0),
  ];

  tools.addMethods(common, {
    slice: (receiver, args) => {
      const [start, end] = getRange(args);
      return create(requireOwnClass(receiver).elements.slice(start, end));
    },
    subarray: (receiver, args) => {
      const typed = requireOwnClass(receiver);
      const [start, end] = getRange(args);
      return create(typed.elements.subarray(start, end), typed.owner);
    },
    set: (receiver, args) => {
      const typed = requireTyped(receiver);
      const offset = tools.toCount(args[1], 0);
      if (offset < 0) throw heap.createError("RangeError", "offset is out of bounds");
      const source = listElements(args[0]).map(toElement);
      if (offset + source.length > typed.elements.length) {
        throw heap.createError("RangeError", "offset is out of bounds");
      }
      heap.touch(typed.owner);
      typed.elements.set(source, offset);
      return undefined;
    },
    map: (receiver, args) => {
      const mapped = create(requireOwnClass(receiver).elements.slice());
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
        .sort((left, right) => toElement(heap.call(compare, undefined, [left, right])));
      heap.touch(typed.owner);
      typed.elements.set(sorted);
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
        const construct = (inputs: readonly unknown[]): TypedArray =>
          Reflect.construct(typedClass, [
            requireBytes(source, BUFFER_NAMES).elements.buffer,
            ...inputs,
          ]);
        const inputs = convertInOrder(typedClass.name, args.slice(1), construct);
        return create(construct(inputs), requireBytes(source, BUFFER_NAMES).owner);
      }
      return create(new typedClass(listElements(source).map(toElement)));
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
      const construct = (inputs: readonly unknown[]): ArrayBufferLike =>
        Reflect.construct(bufferClass, inputs);
      return createBuffer(construct(convertInOrder(name, args.slice(0, 1), construct)));
    };
    tools.addAccessor(
      prototype,
      "byteLength",
      (receiver) => requireBytes(receiver, [name]).elements.byteLength,
    );
    tools.addMethods(prototype, {
      slice: (receiver, args) => {
        const slice = (inputs: readonly unknown[]): ArrayBufferLike =>
          Reflect.apply(
            bufferClass.prototype.slice,
            requireBytes(receiver, [name]).elements.buffer,
            inputs,
          );
        return createBuffer(slice(convertInOrder("slice", args, slice)));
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
    const construct = (inputs: readonly unknown[]): DataView =>
      Reflect.construct(DataView, [requireBytes(args[0], BUFFER_NAMES).elements.buffer, ...inputs]);
    const host = construct(convertInOrder("DataView", args.slice(1), construct));
    const view = heap.createObject("DataView", viewsPrototype);
    view.bytes = create(
      new Uint8Array(host.buffer, host.byteOffset, host.byteLength),
      requireBytes(args[0], BUFFER_NAMES).owner,
    );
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
        const size = requireBytes(receiver, ["DataView"]).elements.byteLength;
        const inputs = convertInOrder(name, args, (readers) =>
          Reflect.apply(method, new DataView(new ArrayBuffer(size)), readers),
        );
        const bytes = requireBytes(receiver, ["DataView"]);
        if (name.startsWith("set")) heap.touch(bytes.owner);
        const elements = bytes.elements;
        const view = new DataView(elements.buffer, elements.byteOffset, elements.byteLength);
        return tools.fromHost(Reflect.apply(method, view, inputs));
      }),
    );
  }
  heap.defineHidden(globals, "DataView", views);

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
          const target = args[0];
          if (name === "copy" && target instanceof JsObject && target.typed !== undefined) {
            heap.touch(target.typed.owner);
          }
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
