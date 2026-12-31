import type { Channel } from "node:diagnostics_channel";
import { getTruth } from "./arithmetic";
import type { Tools } from "./builtin-tools";
import { listNothing, Thrown, type Heap } from "./heap";
import { createDataProperty, getElements, JsObject, type JsValue } from "./values";

const MOST_LISTED = 8;
const MANY = "many";
const TRACED = ["start", "end", "asyncStart", "asyncEnd", "error"] as const;

/** Gives what adds node:diagnostics_channel to a module object. */
export const createChannels = (heap: Heap, tools: Tools) => {
  const subscribers = heap.createObject("Object", null);
  const stores = heap.createObject("Object", null);

  const isMany = (held: JsObject, name: string | symbol) => heap.get(held, name) === MANY;

  const list = (held: JsObject, name: string | symbol) => {
    const known = heap.get(held, name);
    if (known === MANY) throw heap.refuse("a diagnostics channel that gains a subscriber per call");
    return known instanceof JsObject ? getElements(known).map(heap.resolve) : [];
  };

  const add = (held: JsObject, name: string | symbol, value: JsValue) => {
    if (isMany(held, name)) return;
    const known = list(held, name);
    heap.set(held, name, known.length === MOST_LISTED ? MANY : heap.createArray([...known, value]));
  };

  const remove = (held: JsObject, name: string | symbol, value: JsValue) => {
    const known = list(held, name);
    const position = known.findIndex((inner) => heap.isSameKey(inner, value));
    if (position < 0) return false;
    heap.set(held, name, heap.createArray(known.toSpliced(position, 1)));
    return true;
  };

  return (object: JsObject) => {
    const diagnostics = process.getBuiltinModule("diagnostics_channel");

    const getChannel = (value: JsValue) =>
      value instanceof JsObject &&
      value.host !== undefined &&
      value.host instanceof diagnostics.Channel
        ? value.host
        : undefined;

    const getHostedChannel = (host: Channel) => {
      const channel = heap.getHosted(host, "a channel");
      channel.properties.set("name", createDataProperty(host.name));
      return channel;
    };

    const getName = (receiver: JsValue) => {
      const channel = getChannel(receiver);
      if (channel !== undefined) return channel.name;
      throw heap.refuse("a method of a diagnostics channel on another object");
    };

    const isActive = (name: string | symbol) =>
      [subscribers, stores].some((held) => isMany(held, name) || list(held, name).length > 0);

    const publish = (name: string | symbol, message: JsValue) => {
      for (const subscriber of list(subscribers, name)) {
        try {
          heap.call(subscriber, undefined, [message, name]);
        } catch (error) {
          if (!(error instanceof Thrown)) throw error;
          throw heap.refuse("a subscriber of a diagnostics channel that throws");
        }
      }
    };

    const requireStoreless = (name: string | symbol) => {
      if (list(stores, name).length > 0) {
        throw heap.refuse("a diagnostics channel that runs a store");
      }
    };

    const readChannels = (value: JsValue) => {
      if (heap.isText(value)) return heap.toText(value);
      const readChannel = (key: (typeof TRACED)[number]) => {
        const given = heap.get(value, key);
        const channel = getChannel(given);
        if (channel !== undefined) return channel;
        heap.requireDescribed(given);
        if (given instanceof JsObject) tools.requireComplete(given);
        throw heap.createError("TypeError", `nameOrChannels.${key} must be a Channel`);
      };
      return {
        start: readChannel("start"),
        end: readChannel("end"),
        asyncStart: readChannel("asyncStart"),
        asyncEnd: readChannel("asyncEnd"),
        error: readChannel("error"),
      };
    };

    const channelPrototype = heap.getHosted(diagnostics.Channel.prototype, "a channel's prototype");
    tools.addAccessor(channelPrototype, "hasSubscribers", (receiver) =>
      isActive(getName(receiver)),
    );
    tools.addMethods(channelPrototype, {
      publish: (receiver, args) => {
        publish(getName(receiver), args[0]);
        return undefined;
      },
      subscribe: (receiver, args) => {
        const name = getName(receiver);
        add(subscribers, name, tools.requireFunction(args[0]));
        return undefined;
      },
      unsubscribe: (receiver, args) => remove(subscribers, getName(receiver), args[0]),
      bindStore: (receiver, args) => {
        const name = getName(receiver);
        if (isMany(stores, name)) return undefined;
        remove(stores, name, args[0]);
        add(stores, name, args[0]);
        return undefined;
      },
      unbindStore: (receiver, args) => remove(stores, getName(receiver), args[0]),
      runStores: (receiver, args) => {
        const name = getName(receiver);
        requireStoreless(name);
        publish(name, args[0]);
        return heap.call(args[1], args[2], args.slice(3));
      },
      ...("withStoreScope" in diagnostics.Channel.prototype && {
        withStoreScope: (receiver: JsValue) => {
          if (isActive(getName(receiver))) {
            throw heap.refuse("the store scope of a diagnostics channel with subscribers");
          }
          const scope = heap.createPlain();
          heap.set(
            scope,
            Symbol.dispose,
            heap.createFunction("[Symbol.dispose]", 0, () => undefined, listNothing),
          );
          return scope;
        },
      }),
    });

    const hostPrototype: object = Object.getPrototypeOf(diagnostics.tracingChannel("tla"));
    const tracingPrototype = heap.getHosted(hostPrototype, "a tracing channel's prototype");
    const isTraced = (receiver: JsValue) =>
      TRACED.some((key) => isActive(getName(heap.get(receiver, key))));
    tools.addAccessor(tracingPrototype, "hasSubscribers", isTraced);
    for (const key of TRACED) {
      if (!Object.hasOwn(hostPrototype, key)) continue;
      tools.addAccessor(tracingPrototype, key, (receiver) => {
        const host = receiver instanceof JsObject ? receiver.host : undefined;
        if (host === undefined || Object.getPrototypeOf(host) !== hostPrototype) {
          throw heap.refuse("a method of a tracing channel on another object");
        }
        return getHostedChannel(Reflect.get(host, key));
      });
    }

    const listHandled = (receiver: JsValue, handlers: JsValue) =>
      TRACED.flatMap((key) => {
        const handler = heap.get(handlers, key);
        return heap.test(getTruth(handler))
          ? [{ name: getName(heap.get(receiver, key)), handler }]
          : [];
      });

    const trace = (
      receiver: JsValue,
      callback: JsValue,
      self: JsValue,
      args: readonly JsValue[],
    ) => {
      if (isTraced(receiver)) throw heap.refuse("a trace of a tracing channel with subscribers");
      return heap.call(callback, self, args);
    };

    tools.addMethods(tracingPrototype, {
      subscribe: (receiver, args) => {
        for (const handled of listHandled(receiver, args[0])) {
          add(subscribers, handled.name, tools.requireFunction(handled.handler));
        }
        return undefined;
      },
      unsubscribe: (receiver, args) =>
        listHandled(receiver, args[0])
          .map((handled) => remove(subscribers, handled.name, handled.handler))
          .every((isRemoved) => isRemoved),
      traceSync: (receiver, args) => trace(receiver, args[0], args[2], args.slice(3)),
      tracePromise: (receiver, args) => {
        const result = trace(receiver, args[0], args[2], args.slice(3));
        if (result !== undefined && result !== null) heap.get(result, "then");
        return result;
      },
      traceCallback: (receiver, args) => trace(receiver, args[0], args[3], args.slice(4)),
    });

    tools.addMethods(object, {
      channel: (_receiver, args) => {
        const name = args[0];
        if (!heap.isText(name) && typeof name !== "symbol") {
          heap.requireDescribed(name);
          throw heap.createError("TypeError", "A channel's name must be a string or a symbol");
        }
        const label = typeof name === "symbol" ? name : heap.toText(name);
        return getHostedChannel(diagnostics.channel(label));
      },
      tracingChannel: (_receiver, args) => {
        const tracing = diagnostics.tracingChannel(readChannels(args[0]));
        for (const key of TRACED) getHostedChannel(tracing[key]);
        return heap.getHosted(tracing, "a tracing channel");
      },
    });
  };
};
