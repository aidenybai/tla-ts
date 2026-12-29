import { AsyncLocalStorage } from "node:async_hooks";
import type { Hash, Hmac } from "node:crypto";
import { isUint8Array } from "../../realm-checks";
import type { Tools } from "./builtin-tools";
import { listNothing, type Heap } from "./heap";
import type { TypedArrays } from "./typed-arrays";
import { createDataProperty, JsObject, type JsValue } from "./values";

const listClasses = (host: object) =>
  Object.getOwnPropertyNames(host).flatMap((name) => {
    const constructor: unknown = Reflect.get(host, name);
    return typeof constructor === "function" && constructor.prototype !== undefined
      ? [constructor]
      : [];
  });

const IMMUTABLE = [...listClasses(Intl), TextEncoder];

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

  const createMethod = (name: string, method: Function, bound?: object) =>
    heap.createFunction(
      name,
      method.length,
      (receiver, args) => {
        const host = bound ?? requireHost(receiver);
        if (host instanceof Intl.DateTimeFormat && TIMED.includes(name) && args[0] === undefined) {
          if (name === "format") return heap.createUnknown("string");
          throw heap.refuse("a read of the time now");
        }
        const inputs = args.map(tools.toHost);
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
    hosted.call = (_receiver, args) => {
      const inputs = args.map(tools.toHost);
      return fromHost(
        tools.runHost(name, () => Reflect.construct(constructor, inputs)),
        name,
      );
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
      const text = heap.toText(args[0]);
      const segments = heap.createObject(
        "Object",
        heap.getHosted(Object.getPrototypeOf(segmenter.segment(text)), "the segments' prototype"),
      );
      heap.defineHidden(
        segments,
        Symbol.iterator,
        heap.createFunction(
          "[Symbol.iterator]",
          0,
          () => {
            const list = heap.createArray(
              Array.from(segmenter.segment(text), (segment) => tools.fromHost({ ...segment })),
            );
            return heap.call(heap.get(list, "values"), list, []);
          },
          listNothing,
        ),
      );
      return segments;
    },
  });

  const createHasher = (hash: Hash | Hmac, prototype: JsObject) => {
    const hasher = heap.createObject("Object", prototype);
    const requireFresh = () => {
      if (heap.isOld(hasher)) throw heap.refuse("a hash that outlives its step");
    };
    tools.addMethods(hasher, {
      update: (_receiver, args) => {
        requireFresh();
        const inputs = args.map(tools.toHost);
        tools.runHost("update", () => Reflect.apply(hash.update, hash, inputs));
        return hasher;
      },
      digest: (_receiver, args) => {
        requireFresh();
        const inputs = args.map(tools.toHost);
        return fromHost(
          tools.runHost("digest", () => Reflect.apply(hash.digest, hash, inputs)),
          "digest",
        );
      },
    });
    return hasher;
  };

  const readChannelName = (value: JsValue) => {
    if (heap.isText(value)) return heap.toText(value);
    throw heap.refuse("a diagnostics channel whose name isn't a string");
  };

  const addChannel = (host: object, name: string) => {
    const hosted = heap.getHosted(host, `the channel ${name}`);
    heap.defineHidden(hosted, "hasSubscribers", false);
    return hosted;
  };

  const addStorages = (object: JsObject) => {
    const store = heap.createPrivateName("store");
    const requireStorage = (receiver: JsValue): JsObject => {
      if (receiver instanceof JsObject && receiver.properties.has(store)) return receiver;
      throw heap.refuse("a method of AsyncLocalStorage on another object");
    };
    const getStore = (receiver: JsValue) => {
      const property = requireStorage(receiver).properties.get(store);
      return property?.kind === "data" ? heap.resolve(property.value) : undefined;
    };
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
      run: (receiver, args) => {
        const storage = requireStorage(receiver);
        const previous = getStore(storage);
        heap.setProperty(storage, store, createDataProperty(args[0]));
        try {
          return heap.call(args[1], null, args.slice(2));
        } finally {
          heap.setProperty(storage, store, createDataProperty(previous));
        }
      },
    });
  };

  const addModule = (name: string, host: object, object: JsObject) => {
    if (name === "async_hooks") addStorages(object);
    if (name === "path") tools.addHostMethods(object, host, true);
    if (name === "crypto") {
      const crypto = process.getBuiltinModule("crypto");
      const hashPrototype = heap.getHosted(crypto.Hash.prototype, "a hash's prototype");
      tools.addMethods(object, {
        createHash: (_receiver, args) =>
          createHasher(
            tools.runHost("createHash", () =>
              Reflect.apply(
                crypto.createHash,
                crypto,
                args.map((value) => tools.toHost(value)),
              ),
            ),
            hashPrototype,
          ),
        randomUUID: () =>
          heap.readHost("crypto.randomUUID()", "00000000-0000-4000-8000-000000000000"),
      });
    }
    if (name === "diagnostics_channel") {
      const diagnostics = process.getBuiltinModule("diagnostics_channel");
      tools.addMethods(object, {
        channel: (_receiver, args) => {
          const label = readChannelName(args[0]);
          const hosted = addChannel(diagnostics.channel(label), label);
          heap.defineHidden(hosted, "name", label);
          tools.addMethods(hosted, { publish: () => undefined });
          return hosted;
        },
        tracingChannel: (_receiver, args) => {
          const label = readChannelName(args[0]);
          return addChannel(diagnostics.tracingChannel(label), label);
        },
      });
    }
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
      throw heap.refuse("a write of an object to the host's console");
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
