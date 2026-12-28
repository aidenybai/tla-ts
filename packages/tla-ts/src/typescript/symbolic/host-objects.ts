import type { Hash, Hmac } from "node:crypto";
import { isUint8Array } from "../../realm-checks";
import type { Tools } from "./builtin-tools";
import { listNothing, type Heap } from "./heap";
import type { TypedArrays } from "./typed-arrays";
import { JsObject, type JsValue } from "./values";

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

  const createHasher = (hash: Hash | Hmac) => {
    const hasher = heap.createPlain();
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

  const createChannel = () => {
    const channel = heap.createPlain([["hasSubscribers", false]]);
    tools.addMethods(channel, { publish: () => undefined });
    return channel;
  };

  const addModule = (name: string, host: object, object: JsObject) => {
    if (name === "path") tools.addHostMethods(object, host, true);
    if (name === "crypto") {
      const crypto = process.getBuiltinModule("crypto");
      tools.addMethods(object, {
        createHash: (_receiver, args) =>
          createHasher(tools.runHost("createHash", () => crypto.createHash(heap.toText(args[0])))),
        randomUUID: () =>
          heap.readHost("crypto.randomUUID()", "00000000-0000-4000-8000-000000000000"),
      });
    }
    if (name === "diagnostics_channel") {
      tools.addMethods(object, { channel: createChannel, tracingChannel: createChannel });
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
  tools.addMethods(heap.getHosted(performance, "performance"), {
    now: () => heap.readHost("performance.now()", 0),
  });
  return getHostModule;
};
