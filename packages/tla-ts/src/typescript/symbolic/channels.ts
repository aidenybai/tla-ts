import type { Channel } from "node:diagnostics_channel";
import { getTruth } from "./arithmetic";
import type { Tools } from "./builtin-tools";
import { hasSameShape, listNothing, Thrown, type Heap } from "./heap";
import { createSnapshots } from "./snapshots";
import { listWrittenOnly } from "./written-only";
import {
  createDataProperty,
  getElements,
  isSame,
  JsObject,
  type Binding,
  type JsValue,
  type Key,
} from "./values";

const MOST_LISTED = 8;
const ENDLESS = "endless";
const IS_TRANSFORMED = true;
const TRACED = ["start", "end", "asyncStart", "asyncEnd", "error"] as const;

interface Register {
  single: JsObject;
  repeated: JsObject;
}

interface Listed {
  single: readonly JsValue[];
  repeated: readonly JsValue[];
}

type RunInStorage = (storage: JsValue, value: JsValue, run: () => JsValue) => JsValue;

/** Gives what adds node:diagnostics_channel to a module object. */
export const createChannels = (heap: Heap, tools: Tools, runInStorage: RunInStorage) => {
  const snapshots = createSnapshots(heap);
  const createList = () => {
    const list = heap.createObject("Object", null);
    heap.channelLists.add(list);
    return list;
  };
  const createRegister = (): Register => ({ single: createList(), repeated: createList() });
  const subscribers = createRegister();
  const stores = createRegister();
  const transformed = createList();
  const ownLists = new Map<JsObject, JsObject>();

  const locate = (held: JsObject, name: Key) => {
    heap.useChannels();
    if (!heap.isOwnSymbol(name)) return held;
    const own = ownLists.get(held) ?? createList();
    ownLists.set(held, own);
    return own;
  };

  const read = (held: JsObject, name: Key) => heap.get(locate(held, name), name);

  const write = (held: JsObject, name: Key, value: JsValue) =>
    heap.set(locate(held, name), name, value);

  const requireRead = () => {
    if (heap.unread !== undefined || heap.isHostUnread()) throw heap.createUnread();
  };

  const isEndless = (register: Register, name: Key) => {
    requireRead();
    return read(register.single, name) === ENDLESS;
  };

  const readList = (held: JsObject, name: Key) => {
    requireRead();
    const list = read(held, name);
    if (list === ENDLESS) {
      throw heap.refuseValue("a diagnostics channel that gains another subscriber per call");
    }
    return list instanceof JsObject ? getElements(list).map(heap.resolve) : [];
  };

  const isEarlier = (register: Register, name: Key) => {
    const list = read(register.single, name);
    return list instanceof JsObject && (list.isCopy || heap.isOld(list));
  };

  const listNames = (register: Register) => {
    heap.useChannels();
    return heap.getKeys(register.single).filter((name) => !isEndless(register, name));
  };

  const countHolders = () => {
    const counts = new Map<JsObject | Binding, number>();
    for (const register of [subscribers, stores]) {
      for (const name of listNames(register)) {
        const entries = [...readList(register.single, name), ...readList(register.repeated, name)];
        for (const part of entries.flatMap((entry) => [...snapshots.listObjects(entry)])) {
          counts.set(part, (counts.get(part) ?? 0) + 1);
        }
      }
    }
    return counts;
  };

  const isMadeByStep = (entry: JsValue) => entry instanceof JsObject && !heap.isOld(entry);

  const listWritten = (entry: JsValue) =>
    [...snapshots.listObjects(entry)].flatMap((object) => {
      if (!(object instanceof JsObject) || object.getClosure === undefined) return [];
      const closure = object.getClosure();
      const written = new Map(listWrittenOnly(closure.node).map((known) => [known.name, known]));
      return closure.bindings.flatMap((binding) => {
        const variable = written.get(binding.name);
        return variable === undefined ? [] : [{ binding, first: variable.first }];
      });
    });

  const isCopied = (entry: JsValue) =>
    entry instanceof JsObject && (entry.isCopy || heap.isOld(entry));

  const clearWritten = (entry: JsValue) => {
    for (const written of listWritten(entry)) {
      const list = heap.resolve(written.binding.value);
      if (written.first !== undefined) heap.setBinding(written.binding, written.first.value);
      else if (list instanceof JsObject) heap.set(list, "length", 0);
    }
  };

  const clearEarlier = (register: Register, name: Key) => {
    if (isEndless(register, name)) return;
    if (isEarlier(register, name)) {
      for (const entry of readList(register.single, name)) clearWritten(entry);
    }
    for (const entry of readList(register.repeated, name)) clearWritten(entry);
  };

  const readListed = (register: Register, name: Key): Listed => {
    const single = readList(register.single, name);
    const repeated = readList(register.repeated, name);
    if (!isEarlier(register, name) || single.length + repeated.length < 2) {
      return { single, repeated };
    }
    const counts = countHolders();
    const groups = new Map<JsValue | symbol, JsValue[]>();
    for (const entry of [...repeated, ...single]) {
      const written = new Set(
        listWritten(entry).flatMap((part) => [part.binding, heap.resolve(part.binding.value)]),
      );
      const isAlone = [...snapshots.listObjects(entry)].every(
        (part) => counts.get(part) === 1 || written.has(part),
      );
      const text = isAlone ? snapshots.copyValue(entry).text : Symbol("shared");
      groups.set(text, [...(groups.get(text) ?? []), entry]);
    }
    const lists = [...groups.values()];
    const isRepeated = (list: readonly JsValue[]) => list.length > 1 || repeated.includes(list[0]);
    return {
      single: lists.flatMap((list) => (isRepeated(list) ? [] : list)),
      repeated: lists.flatMap((list) => (isRepeated(list) ? [list[0]] : [])),
    };
  };

  const writeListed = (register: Register, name: Key, listed: Listed) => {
    write(register.single, name, heap.createArray(listed.single));
    if (listed.repeated.length !== readList(register.repeated, name).length) {
      write(register.repeated, name, heap.createArray(listed.repeated));
    }
  };

  const noteFunction = (value: JsValue) => {
    if (!(value instanceof JsObject) || value.call === undefined) return;
    const captured = (value.listCaptured?.() ?? []).map((part) =>
      part instanceof JsObject && heap.isOld(part) ? part.id : "",
    );
    const start = value.code === undefined ? value.id : value.code.pos;
    const file = value.code?.getSourceFile().fileName ?? "";
    heap.channelFunctions.set(JSON.stringify([file, start, ...captured]), value);
  };

  const add = (register: Register, name: Key, value: JsValue) => {
    noteFunction(value);
    if (isEndless(register, name)) return;
    clearEarlier(register, name);
    const listed = readListed(register, name);
    if (
      isEarlier(register, name) &&
      listed.single.filter(isMadeByStep).length + listed.repeated.length > MOST_LISTED
    ) {
      write(register.single, name, ENDLESS);
      return;
    }
    writeListed(register, name, { ...listed, single: [...listed.single, value] });
  };

  const remove = (register: Register, name: Key, value: JsValue) => {
    const listed = readListed(register, name);
    const withoutValue = (entries: readonly JsValue[]) => {
      const position = entries.findIndex((entry) => heap.isSameKey(entry, value));
      return position < 0 ? entries : entries.toSpliced(position, 1);
    };
    const repeated = withoutValue(listed.repeated);
    if (repeated !== listed.repeated) {
      const isLast = heap.test(heap.createUnknown("boolean"));
      writeListed(register, name, isLast ? { ...listed, repeated } : listed);
      return true;
    }
    const single = withoutValue(listed.single);
    if (single === listed.single) return false;
    writeListed(register, name, { ...listed, single });
    return true;
  };

  const settle = () => {
    for (const register of [subscribers, stores]) {
      for (const name of listNames(register)) {
        if (isEarlier(register, name)) writeListed(register, name, readListed(register, name));
      }
    }
  };

  const runUnchanged = (run: () => void) => {
    const firstNew = heap.getCount();
    const before = heap.mark();
    run();
    const difference = heap.getDifference(before, heap.mark());
    const isUnchanged =
      difference.objects.every(
        (change) =>
          (change.object.id >= firstNew && change.object.opened === undefined) ||
          (hasSameShape(change.object, change.before) &&
            [...change.before.properties].every((entry) => {
              const property = entry[1];
              const now = change.object.properties.get(entry[0]);
              return (
                property.kind !== "data" ||
                (now?.kind === "data" && isSame(property.value, now.value))
              );
            })),
      ) &&
      difference.bindings.every(
        (change) => change.binding.id >= firstNew || isSame(change.before, change.after),
      );
    if (!isUnchanged || heap.isHostUnread()) {
      throw heap.refuseValue(
        "a diagnostics channel that gains another subscriber per call, which changes the state",
      );
    }
  };

  return (object: JsObject) => {
    const diagnostics = process.getBuiltinModule("diagnostics_channel");

    const createArgumentError = (message: string) => {
      const thrown = heap.createError("TypeError", message);
      heap.set(thrown.value, "code", "ERR_INVALID_ARG_TYPE");
      return thrown;
    };

    const requireSubscriber = (value: JsValue) => {
      heap.requireDescribed(value);
      if (value instanceof JsObject && value.call !== undefined) return value;
      throw createArgumentError("The subscription must be a function");
    };

    const getChannel = (value: JsValue) =>
      value instanceof JsObject &&
      value.host !== undefined &&
      value.host instanceof diagnostics.Channel
        ? value.host
        : undefined;

    const getHostedChannel = (host: Channel) => {
      const channel = heap.getHosted(host, "a channel");
      channel.properties.set("name", createDataProperty(host.name));
      heap.channels.add(channel);
      return channel;
    };

    const getName = (receiver: JsValue) => {
      const channel = getChannel(receiver);
      if (channel !== undefined) return channel.name;
      throw heap.refuse("a method of a diagnostics channel on another object");
    };

    const isActive = (name: string | symbol) =>
      [subscribers, stores].some((register) => {
        if (isEndless(register, name)) return true;
        const listed = readListed(register, name);
        return listed.single.length + listed.repeated.length > 0;
      });

    const publish = (name: string | symbol, message: JsValue) => {
      clearEarlier(subscribers, name);
      const listed = readListed(subscribers, name);
      const run = (subscriber: JsValue) => {
        try {
          heap.call(subscriber, undefined, [message, name]);
        } catch (error) {
          if (!(error instanceof Thrown)) throw error;
          throw heap.refuseValue("a subscriber of a diagnostics channel that throws");
        }
      };
      const runAgain = (subscriber: JsValue) => {
        run(subscriber);
        clearWritten(subscriber);
      };
      const runRepeated = () => {
        for (const subscriber of listed.repeated) runUnchanged(() => runAgain(subscriber));
      };
      if (listed.single.some(isMadeByStep)) settle();
      if (listed.repeated.length === 1 && !listed.single.some(isCopied)) {
        runAgain(listed.repeated[0]);
      }
      runRepeated();
      for (const subscriber of listed.single) {
        run(subscriber);
        runRepeated();
      }
    };

    const runStores = (name: string | symbol, data: JsValue, run: () => JsValue) => {
      const listed = readListed(stores, name);
      if (read(transformed, name) === true) {
        throw heap.refuseValue("a diagnostics channel that transforms what a store holds");
      }
      const start = () => {
        publish(name, data);
        return run();
      };
      return listed.single.reduceRight<() => JsValue>(
        (inner, store) => () => runInStorage(store, data, inner),
        start,
      )();
    };

    const readChannels = (value: JsValue) => {
      if (heap.isText(value)) return heap.toText(value);
      const readChannel = (key: (typeof TRACED)[number]) => {
        const given = heap.get(value, key);
        const channel = getChannel(given);
        if (channel !== undefined) return channel;
        heap.requireDescribed(given);
        if (given instanceof JsObject) tools.requireComplete(given);
        throw createArgumentError(`nameOrChannels.${key} must be a Channel`);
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
        add(subscribers, name, requireSubscriber(args[0]));
        return undefined;
      },
      unsubscribe: (receiver, args) => remove(subscribers, getName(receiver), args[0]),
      bindStore: (receiver, args) => {
        const name = getName(receiver);
        noteFunction(args[1]);
        if (args[1] !== undefined) write(transformed, name, IS_TRANSFORMED);
        if (isEndless(stores, name)) return undefined;
        remove(stores, name, args[0]);
        add(stores, name, args[0]);
        return undefined;
      },
      unbindStore: (receiver, args) => remove(stores, getName(receiver), args[0]),
      runStores: (receiver, args) =>
        runStores(getName(receiver), args[0], () => heap.call(args[1], args[2], args.slice(3))),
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
      if (isTraced(receiver))
        throw heap.refuseValue("a trace of a tracing channel with subscribers");
      return heap.call(callback, self, args);
    };

    const createContext = () => {
      let isPlain = false;
      const probe = diagnostics.tracingChannel("tla");
      const note = (context: unknown) => {
        isPlain = context instanceof Object;
      };
      probe.start.subscribe(note);
      probe.traceSync(() => undefined);
      probe.start.unsubscribe(note);
      return isPlain ? heap.createPlain() : heap.createObject("Object", null);
    };

    const traceSync = (
      receiver: JsValue,
      callback: JsValue,
      given: JsValue,
      self: JsValue,
      args: readonly JsValue[],
    ) => {
      const readName = (key: (typeof TRACED)[number]) => getName(heap.get(receiver, key));
      const start = readName("start");
      const end = readName("end");
      const failed = readName("error");
      const context = given === undefined ? createContext() : given;
      if (!(context instanceof JsObject)) {
        throw heap.refuse("a trace with a context that is no object");
      }
      return runStores(start, context, () => {
        try {
          const result = heap.call(callback, self, args);
          heap.set(context, "result", result);
          return result;
        } catch (error) {
          if (!(error instanceof Thrown)) throw error;
          heap.set(context, "error", error.value);
          publish(failed, context);
          throw error;
        } finally {
          publish(end, context);
        }
      });
    };

    tools.addMethods(tracingPrototype, {
      subscribe: (receiver, args) => {
        for (const handled of listHandled(receiver, args[0])) {
          add(subscribers, handled.name, requireSubscriber(handled.handler));
        }
        return undefined;
      },
      unsubscribe: (receiver, args) =>
        listHandled(receiver, args[0])
          .map((handled) => remove(subscribers, handled.name, handled.handler))
          .every((isRemoved) => isRemoved),
      traceSync: (receiver, args) =>
        isTraced(receiver)
          ? traceSync(receiver, args[0], args[1], args[2], args.slice(3))
          : heap.call(args[0], args[2], args.slice(3)),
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
          throw createArgumentError("A channel's name must be a string or a symbol");
        }
        const label = typeof name === "symbol" ? name : heap.toText(name);
        return getHostedChannel(diagnostics.channel(label));
      },
      tracingChannel: (_receiver, args) => {
        const tracing = diagnostics.tracingChannel(readChannels(args[0]));
        for (const key of TRACED) getHostedChannel(tracing[key]);
        heap.listedHosts.add(tracing);
        return heap.getHosted(tracing, "a tracing channel");
      },
    });
  };
};
