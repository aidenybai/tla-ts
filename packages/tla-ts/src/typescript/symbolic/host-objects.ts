import { AsyncLocalStorage } from "node:async_hooks";
import type { Hash } from "node:crypto";
import { format } from "node:path";
import { getPresent } from "../../get-present";
import { isUint8Array } from "../../realm-checks";
import { getArithmetic, getRelation } from "./arithmetic";
import type { Tools } from "./builtin-tools";
import { createChannels } from "./channels";
import { listNothing, Thrown, type Heap } from "./heap";
import type { TypedArrays } from "./typed-arrays";
import {
  createDataProperty,
  isIncomplete,
  isOpaque,
  JsObject,
  PrivateName,
  Symbolic,
  type JsValue,
} from "./values";

const listClasses = (host: object) =>
  Object.getOwnPropertyNames(host).flatMap((name) => {
    const constructor: unknown = Reflect.get(host, name);
    return typeof constructor === "function" && constructor.prototype !== undefined
      ? [constructor]
      : [];
  });

const IMMUTABLE = [...listClasses(Intl), TextEncoder, TextDecoder];

const TIMED: readonly string[] = ["format", "formatToParts"];

/** Adds the host's objects whose methods give the same result for the same arguments, which the host runs. */
export const addHostObjects = (heap: Heap, tools: Tools, typedArrays: TypedArrays) => {
  const fromHost = (value: unknown, name: string): JsValue => {
    if (isUint8Array(value)) return typedArrays.createCopy(value);
    return typeof value === "object" &&
      value !== null &&
      IMMUTABLE.some((constructor) => value instanceof constructor)
      ? heap.getHosted(value, name)
      : tools.fromHost(value);
  };

  const requireHost = (receiver: JsValue): object => {
    if (receiver instanceof JsObject && receiver.host !== undefined) return receiver.host;
    throw heap.createError("TypeError", "Method called on an incompatible receiver");
  };

  const unknownFormats = new Set<object>();

  const isUnknownFormat = (options: JsValue) => {
    let isUnknown = false;
    let holder = options instanceof JsObject ? options : null;
    while (holder !== null && !heap.isBuiltin(holder)) {
      if (isIncomplete(holder) || holder.proxy !== undefined) return false;
      for (const [key, property] of holder.properties) {
        if (property.kind !== "data" || key instanceof PrivateName) return false;
        const value = heap.get(holder, key);
        if (value instanceof JsObject || isOpaque(value)) return false;
        if (!(value instanceof Symbolic) || value.type === "boolean") continue;
        heap.listPlaces(value.value.text);
        isUnknown = true;
      }
      holder = heap.getPrototypeOf(holder);
    }
    return isUnknown;
  };

  const createUnknownFormat = (locales: unknown) => {
    const host = tools.runHost("NumberFormat", () =>
      Reflect.construct(Intl.NumberFormat, [locales]),
    );
    if (heap.test(heap.createUnknown("boolean"))) {
      throw new Thrown(heap.createOpaque("what a NumberFormat throws"), heap.node);
    }
    unknownFormats.add(host);
    return host;
  };

  const createFormatted = () => {
    const text = getPresent(heap.createUnknownText)(heap.nameUnknown("a formatted number"));
    if (!(text instanceof Symbolic)) return text;
    const length = getPresent(heap.unknownTextLengths.get(text.value.text));
    heap.unknownTextLengths.set(text.value.text, getArithmetic("+", length, 1, heap.node));
    return text;
  };

  const createMethod = (name: string, method: Function, bound?: object) =>
    heap.createFunction(
      name,
      method.length,
      (receiver, args) => {
        const host = bound ?? requireHost(receiver);
        if (host instanceof Intl.DateTimeFormat && TIMED.includes(name) && args[0] === undefined) {
          if (name === "format") return heap.createUnknown("string");
          throw heap.refuseValue("a read of the time now");
        }
        const inputs = args.map(tools.toHost);
        if (unknownFormats.has(host)) {
          if (name !== "format") throw heap.refuseValue("a format that depends on the state");
          tools.runHost(name, () => Reflect.apply(method, host, inputs));
          return createFormatted();
        }
        const options = args[1];
        if (host instanceof TextDecoder && options instanceof JsObject) {
          inputs[1] = {
            get stream() {
              if (!heap.toConcrete(heap.get(options, "stream"))) return false;
              throw heap.refuse("a TextDecoder that keeps part of its input for the next call");
            },
          };
        }
        if (name === "encodeInto" && options instanceof JsObject && options.typed !== undefined) {
          heap.touch(options.typed.owner);
        }
        return fromHost(
          tools.runHost(name, () => Reflect.apply(method, host, inputs)),
          name,
        );
      },
      listNothing,
    );

  const addClass = (constructor: Function) => {
    const name = constructor.name;
    const hosted = heap.getHosted(constructor, name);
    hosted.call = (_receiver, args, newTarget) => {
      const inputs = args.map(tools.toHost);
      const made = fromHost(
        constructor === Intl.NumberFormat && isUnknownFormat(args[1])
          ? createUnknownFormat(inputs[0])
          : tools.runHost(name, () =>
              newTarget === undefined
                ? Reflect.apply(constructor, undefined, inputs)
                : Reflect.construct(constructor, inputs),
            ),
        name,
      );
      if (newTarget !== undefined && made instanceof JsObject) {
        const newPrototype = heap.get(newTarget, "prototype");
        if (newPrototype instanceof JsObject) made.prototype = newPrototype;
      }
      return made;
    };
    const prototype = heap.getHosted(constructor.prototype, `${name}'s prototype`);
    for (const [key, descriptor] of Object.entries(
      Object.getOwnPropertyDescriptors(constructor.prototype),
    )) {
      const method: unknown = descriptor.value;
      const getter = descriptor.get;
      if (typeof method === "function" && key !== "constructor") {
        heap.defineHidden(prototype, key, createMethod(key, method));
      }
      if (getter === undefined) continue;
      tools.addAccessor(prototype, key, (receiver) => {
        const host = requireHost(receiver);
        const value: unknown = Reflect.apply(getter, host, []);
        return typeof value === "function" ? createMethod(key, value, host) : fromHost(value, key);
      });
    }
    for (const key of Object.getOwnPropertyNames(constructor)) {
      const method: unknown = Reflect.get(constructor, key);
      if (typeof method === "function" && key !== "prototype") {
        heap.defineHidden(hosted, key, createMethod(key, method, constructor));
      }
    }
  };
  for (const constructor of IMMUTABLE) addClass(constructor);

  tools.addMethods(heap.getHosted(Intl.Segmenter.prototype, "Segmenter's prototype"), {
    segment: (receiver, args) => {
      const segmenter = requireHost(receiver);
      if (!(segmenter instanceof Intl.Segmenter)) {
        throw heap.createError("TypeError", "Method called on an incompatible receiver");
      }
      const segments = segmenter.segment(heap.toText(args[0]));
      const prototype = heap.getHosted(Object.getPrototypeOf(segments), "the segments' prototype");
      if (!prototype.properties.has(Symbol.iterator)) {
        heap.defineHidden(
          prototype,
          Symbol.iterator,
          heap.createFunction(
            "[Symbol.iterator]",
            0,
            (inner) => {
              const host = requireHost(inner);
              const list = heap.createArray(
                [...Reflect.apply(segments[Symbol.iterator], host, [])].map((segment) =>
                  tools.fromHost({ ...segment }),
                ),
              );
              return heap.call(heap.get(list, "values"), list, []);
            },
            listNothing,
          ),
        );
        heap.defineHidden(
          prototype,
          "containing",
          heap.createFunction(
            "containing",
            1,
            (inner, positions) => {
              const host = requireHost(inner);
              const position = positions[0];
              if (!(position instanceof Symbolic && position.type === "number")) {
                const index = heap.toKnownNumber(position, "a position that depends on the state");
                const held = Reflect.apply(segments.containing, host, [index]);
                return held && tools.fromHost({ ...held });
              }
              const isBelow = (end: number) =>
                heap.test(getRelation("<", position, end, heap.node));
              if (heap.test(getRelation("<=", position, -1, heap.node))) return undefined;
              const found = [...Reflect.apply(segments[Symbol.iterator], host, [])].find(
                (segment) => isBelow(segment.index + segment.segment.length),
              );
              return found && tools.fromHost({ ...found });
            },
            listNothing,
          ),
        );
      }
      return heap.getHosted(segments, "segments");
    },
  });

  const addHashes = (object: JsObject) => {
    const crypto = process.getBuiltinModule("crypto");
    const requireHash = (receiver: JsValue): Hash => {
      const host = requireHost(receiver);
      if (!(host instanceof crypto.Hash)) throw heap.refuse("a method of a hash on another object");
      if (receiver instanceof JsObject && heap.isOld(receiver)) {
        throw heap.refuseValue("a hash that outlives its step");
      }
      return host;
    };
    tools.addMethods(heap.getHosted(crypto.Hash.prototype, "a hash's prototype"), {
      update: (receiver, args) => {
        const hash = requireHash(receiver);
        const inputs = args.map((value) => tools.toHost(value));
        tools.runHost("update", () => Reflect.apply(hash.update, hash, inputs));
        return receiver;
      },
      copy: (receiver, args) => {
        const hash = requireHash(receiver);
        const inputs = args.map((value) => tools.toHost(value));
        return heap.getHosted(
          tools.runHost("copy", () => Reflect.apply(hash.copy, hash, inputs)),
          "a hash",
        );
      },
      digest: (receiver, args) => {
        const hash = requireHash(receiver);
        const inputs = args.map((value) => tools.toHost(value));
        return fromHost(
          tools.runHost("digest", () => Reflect.apply(hash.digest, hash, inputs)),
          "digest",
        );
      },
    });
    tools.addMethods(object, {
      createHash: (_receiver, args) => {
        const inputs = args.map((value) => tools.toHost(value));
        return heap.getHosted(
          tools.runHost("createHash", () => Reflect.apply(crypto.createHash, crypto, inputs)),
          "a hash",
        );
      },
      randomUUID: () =>
        heap.readHost("crypto.randomUUID()", "00000000-0000-4000-8000-000000000000"),
    });
  };

  const store = heap.createPrivateName("store");

  const requireStorage = (receiver: JsValue): JsObject => {
    if (receiver instanceof JsObject && receiver.properties.has(store)) return receiver;
    throw heap.refuse("a method of AsyncLocalStorage on another object");
  };

  const getStore = (receiver: JsValue) => {
    const storage = requireStorage(receiver);
    if (heap.isUnread(storage)) throw heap.createUnread();
    const property = storage.properties.get(store);
    return property?.kind === "data" ? heap.resolve(property.value) : undefined;
  };

  const runInStorage = (receiver: JsValue, value: JsValue, run: () => JsValue) => {
    const storage = requireStorage(receiver);
    const previous = getStore(storage);
    heap.setProperty(storage, store, createDataProperty(value));
    try {
      return run();
    } finally {
      heap.setProperty(storage, store, createDataProperty(previous));
    }
  };

  const addStorages = (object: JsObject) => {
    const hosted = heap.getHosted(AsyncLocalStorage, "AsyncLocalStorage");
    const prototype = heap.getHosted(AsyncLocalStorage.prototype, "AsyncLocalStorage's prototype");
    hosted.call = (_receiver, args, newTarget) => {
      if (newTarget !== hosted || args[0] !== undefined) {
        throw heap.refuse("an AsyncLocalStorage with options or of another class");
      }
      const storage = heap.createObject("Object", prototype);
      storage.properties.set(store, createDataProperty(undefined));
      return storage;
    };
    heap.defineHidden(object, "AsyncLocalStorage", hosted);
    tools.addMethods(prototype, {
      getStore,
      run: (receiver, args) =>
        runInStorage(receiver, args[0], () => heap.call(args[1], null, args.slice(2))),
    });
  };

  const addChannels = createChannels(heap, tools, runInStorage);

  const addModule = (name: string, host: object, object: JsObject) => {
    if (name === "async_hooks") addStorages(object);
    if (name === "path") {
      heap.defineHidden(object, "format", createMethod("format", format, host));
      tools.addHostMethods(object, host, true);
    }
    if (name === "crypto") addHashes(object);
    if (name === "diagnostics_channel") addChannels(object);
    heap.matchHost();
  };

  const modules = new Map<string, JsObject>();

  /** One of Node's own modules, or undefined where Node has none of the name. */
  const getHostModule = (specifier: string): JsObject | undefined => {
    const name = specifier.replace(/^node:/, "");
    const known = modules.get(name);
    if (known !== undefined) return known;
    const host: object | undefined = process.getBuiltinModule(name);
    if (host === undefined) return undefined;
    const object = heap.getHosted(host, specifier);
    modules.set(name, object);
    addModule(name, host, object);
    return object;
  };

  tools.addMethods(heap.getHosted(crypto, "crypto"), {
    randomUUID: () => heap.readHost("crypto.randomUUID()", "00000000-0000-4000-8000-000000000000"),
  });
  const write = (_receiver: JsValue, args: readonly JsValue[]) => {
    if (args.some((value) => value instanceof JsObject)) {
      throw heap.refuseValue("a write of an object to the host's console");
    }
    return undefined;
  };
  const createTask = (_receiver: JsValue, args: readonly JsValue[]) => {
    if (!heap.isText(args[0]) || heap.toText(args[0]) === "") {
      throw heap.createError("Error", "First argument must be a non-empty string.");
    }
    const task = heap.createPlain();
    const run = heap.createFunction(
      "run",
      0,
      (receiver, inputs) => {
        if (receiver !== task) {
          throw heap.createError("Error", "'run' called with illegal receiver.");
        }
        const action = inputs[0];
        if (!(action instanceof JsObject) || action.call === undefined) {
          throw heap.createError("Error", "First argument must be a function.");
        }
        return heap.call(action, undefined, []);
      },
      () => [task],
    );
    heap.set(task, "run", run);
    return task;
  };
  tools.addMethods(heap.getHosted(console, "console"), {
    createTask,
    debug: write,
    error: write,
    info: write,
    log: write,
    warn: write,
  });
  tools.addMethods(heap.getHosted(performance, "performance"), {
    now: () => heap.readHost("performance.now()", 0),
  });
  return getHostModule;
};
