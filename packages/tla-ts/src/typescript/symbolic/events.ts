import type { Method, Tools } from "./builtin-tools";
import { Thrown, type Heap } from "./heap";
import { createDataProperty, JsObject, type JsValue, type PrivateName } from "./values";

interface ListenerOptions {
  isOnce: boolean;
  isCapture: boolean;
  isResisting: boolean;
  signal: JsValue;
}

/** Adds EventTarget, Event, CustomEvent, AbortController, AbortSignal and DOMException, as Node runs them. */
export const addEvents = (heap: Heap, tools: Tools, toBoolean: (value: JsValue) => boolean) => {
  const listeners = heap.createPrivateName("listeners");
  const eventType = heap.createPrivateName("type");
  const target = heap.createPrivateName("target");
  const isDispatched = heap.createPrivateName("isDispatched");
  const isStopped = heap.createPrivateName("isStopped");
  const isCancelable = heap.createPrivateName("isCancelable");
  const isPrevented = heap.createPrivateName("isPrevented");
  const detail = heap.createPrivateName("detail");
  const isAborted = heap.createPrivateName("isAborted");
  const abortReason = heap.createPrivateName("reason");
  const ownSignal = heap.createPrivateName("signal");
  const errorName = heap.createPrivateName("name");
  const errorMessage = heap.createPrivateName("message");

  const hasField = (value: JsValue, name: PrivateName): value is JsObject =>
    value instanceof JsObject && value.properties.has(name);

  const getField = (value: JsValue, name: PrivateName): JsValue => {
    const property = hasField(value, name) ? value.properties.get(name) : undefined;
    if (property?.kind === "data") return heap.resolve(property.value);
    throw heap.createError("TypeError", `Value of "this" must have a ${name.text}`);
  };

  const setField = (object: JsObject, name: PrivateName, value: JsValue) =>
    heap.setProperty(object, name, createDataProperty(value));

  const createOf = (host: { prototype: object; name: string }) =>
    heap.createObject("Object", heap.getHosted(host.prototype, `${host.name}'s prototype`));

  const addClass = (
    host: { prototype: object; name: string },
    construct: (args: readonly JsValue[], prototype: JsObject) => JsObject,
  ) => {
    const constructor = heap.getHosted(host, host.name);
    constructor.call = (_receiver, args, newTarget) => {
      if (newTarget === undefined) {
        throw heap.createError("TypeError", `Class constructor ${host.name} needs 'new'`);
      }
      const prototype = heap.get(newTarget, "prototype");
      return construct(
        args,
        prototype instanceof JsObject
          ? prototype
          : heap.getHosted(host.prototype, `${host.name}'s prototype`),
      );
    };
    return heap.getHosted(host.prototype, `${host.name}'s prototype`);
  };

  const listOfType = (object: JsObject, type: string) =>
    tools
      .list(getField(object, listeners))
      .filter((record) => record instanceof JsObject && heap.get(record, "type") === type);

  const remove = (object: JsObject, shouldRemove: (record: JsValue) => boolean) => {
    const records = tools.list(getField(object, listeners));
    const kept = records.filter((record) => !shouldRemove(record));
    if (kept.length < records.length) setField(object, listeners, heap.createArray(kept));
  };

  const isMatching = (record: JsValue, type: JsValue, listener: JsValue, isCapture: boolean) =>
    heap.get(record, "type") === type &&
    heap.get(record, "listener") === listener &&
    heap.get(record, "isCapture") === isCapture;

  const add = (object: JsObject, type: JsValue, listener: JsObject, options: ListenerOptions) => {
    const records = tools.list(getField(object, listeners));
    if (records.some((record) => isMatching(record, type, listener, options.isCapture))) return;
    const record = heap.createPlain([
      ["type", type],
      ["listener", listener],
      ["isOnce", options.isOnce],
      ["isCapture", options.isCapture],
      ["isResisting", options.isResisting],
    ]);
    setField(object, listeners, heap.createArray([...records, record]));
  };

  const readOptions = (options: JsValue): ListenerOptions => {
    if (options === undefined || options === null || typeof options === "boolean") {
      return {
        isOnce: false,
        isCapture: options === true,
        isResisting: false,
        signal: undefined,
      };
    }
    if (!(options instanceof JsObject)) {
      throw heap.createError("TypeError", 'The "options" argument must be of type object');
    }
    const isOnce = toBoolean(heap.get(options, "once"));
    const isCapture = toBoolean(heap.get(options, "capture"));
    if (toBoolean(heap.get(options, "passive"))) throw heap.refuse("a passive event listener");
    return { isOnce, isCapture, isResisting: false, signal: heap.get(options, "signal") };
  };

  const readListener = (listener: JsValue): JsObject | undefined => {
    if (listener === undefined || listener === null) return undefined;
    if (!(listener instanceof JsObject)) {
      throw heap.createError("TypeError", 'The "listener" argument must be an EventListener');
    }
    if (listener.call === undefined) throw heap.refuse("an event listener that is an object");
    return listener;
  };

  const requireTarget = (receiver: JsValue): JsObject => {
    if (hasField(receiver, listeners)) return receiver;
    throw heap.createError("TypeError", 'Value of "this" must be of type EventTarget');
  };

  const requireCount = (args: readonly JsValue[], count: number) => {
    if (args.length < count) throw heap.createError("TypeError", "Missing arguments");
  };

  const callListener = (object: JsObject, record: JsValue, event: JsObject) => {
    try {
      const result = heap.call(heap.get(record, "listener"), object, [event]);
      if (result instanceof JsObject) {
        const then = heap.get(result, "then");
        if (then instanceof JsObject && then.call !== undefined) heap.call(then, result, []);
      }
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      throw heap.refuse("an event listener that throws, which ends the process");
    }
  };

  const dispatch = (object: JsObject, event: JsObject) => {
    const type = heap.toText(getField(event, eventType));
    setField(event, target, object);
    setField(event, isDispatched, true);
    let records = listOfType(object, type);
    let record = records[0];
    while (record !== undefined) {
      const known = records;
      const rest = known.slice(known.indexOf(record) + 1);
      if (getField(event, isStopped) !== true || heap.get(record, "isResisting") === true) {
        if (heap.get(record, "isOnce") === true) {
          const finished = record;
          remove(object, (inner) => inner === finished);
        }
        callListener(object, record, event);
        setField(event, isDispatched, false);
      }
      records = listOfType(object, type);
      const next = rest.find((inner) => records.includes(inner));
      if (
        next === undefined &&
        rest.length > 0 &&
        records.some((inner) => !known.includes(inner))
      ) {
        throw heap.refuse("an event listener that removes each later listener and adds another");
      }
      record = next;
    }
    setField(event, isDispatched, false);
  };

  const initEvent = (event: JsObject, type: JsValue, options: JsValue) => {
    if (options !== undefined && options !== null && !(options instanceof JsObject)) {
      throw heap.createError("TypeError", 'The "options" argument must be of type object');
    }
    const hasOptions = options instanceof JsObject;
    if (hasOptions && toBoolean(heap.get(options, "bubbles"))) {
      throw heap.refuse("an event that bubbles");
    }
    const canCancel = hasOptions && toBoolean(heap.get(options, "cancelable"));
    if (hasOptions && toBoolean(heap.get(options, "composed"))) {
      throw heap.refuse("a composed event");
    }
    setField(event, eventType, heap.toText(type));
    setField(event, isCancelable, canCancel);
    setField(event, isPrevented, false);
    setField(event, isStopped, false);
    setField(event, isDispatched, false);
    setField(event, target, null);
    return event;
  };

  const addAccessors = (prototype: JsObject, accessors: { readonly [name: string]: Method }) => {
    for (const [name, get] of Object.entries(accessors)) tools.addAccessor(prototype, name, get);
  };

  const events = addClass(Event, (args, prototype) => {
    requireCount(args, 1);
    return initEvent(heap.createObject("Object", prototype), args[0], args[1]);
  });
  addAccessors(events, {
    type: (receiver) => getField(receiver, eventType),
    target: (receiver) => getField(receiver, target),
    currentTarget: (receiver) =>
      getField(receiver, isDispatched) === true ? getField(receiver, target) : null,
    cancelable: (receiver) => getField(receiver, isCancelable),
    defaultPrevented: (receiver) => getField(receiver, isPrevented),
  });
  tools.addMethods(events, {
    preventDefault: (receiver) => {
      if (getField(receiver, isCancelable) === true && receiver instanceof JsObject) {
        setField(receiver, isPrevented, true);
      }
      return undefined;
    },
    stopImmediatePropagation: (receiver) => {
      getField(receiver, eventType);
      if (receiver instanceof JsObject) setField(receiver, isStopped, true);
      return undefined;
    },
  });

  const customEvents = addClass(CustomEvent, (args, prototype) => {
    requireCount(args, 1);
    const event = initEvent(heap.createObject("Object", prototype), args[0], args[1]);
    const value = args[1] instanceof JsObject ? heap.get(args[1], "detail") : undefined;
    setField(event, detail, value === undefined ? null : value);
    return event;
  });
  addAccessors(customEvents, { detail: (receiver) => getField(receiver, detail) });

  const initTarget = (object: JsObject) => {
    setField(object, listeners, heap.createArray([]));
    return object;
  };

  const targets = addClass(EventTarget, (_args, prototype) =>
    initTarget(heap.createObject("Object", prototype)),
  );
  tools.addMethods(targets, {
    addEventListener: (receiver, args) => {
      const object = requireTarget(receiver);
      requireCount(args, 2);
      const options = readOptions(args[2]);
      const signal = options.signal;
      if (signal !== undefined) {
        if (!(signal instanceof JsObject)) {
          throw heap.createError("TypeError", 'The "options.signal" property must be a signal');
        }
        if (!hasField(signal, isAborted)) throw heap.refuse("a signal of another class");
        if (getField(signal, isAborted) === true) return undefined;
        const stop = heap.createFunction(
          "",
          0,
          () => {
            heap.call(heap.get(object, "removeEventListener"), object, [
              args[0],
              args[1],
              options.isCapture,
            ]);
            return undefined;
          },
          () => [object, args[0], args[1]],
        );
        add(signal, "abort", stop, {
          isOnce: true,
          isCapture: false,
          isResisting: true,
          signal: undefined,
        });
      }
      const listener = readListener(args[1]);
      if (listener !== undefined) add(object, heap.toText(args[0]), listener, options);
      return undefined;
    },
    removeEventListener: (receiver, args) => {
      const object = requireTarget(receiver);
      requireCount(args, 2);
      const listener = readListener(args[1]);
      if (listener === undefined) return undefined;
      const type = heap.toText(args[0]);
      const options = args[2];
      const isCapture =
        options === true || (options instanceof JsObject && heap.get(options, "capture") === true);
      remove(object, (record) => isMatching(record, type, listener, isCapture));
      return undefined;
    },
    dispatchEvent: (receiver, args) => {
      const object = requireTarget(receiver);
      requireCount(args, 1);
      const event = args[0];
      if (!hasField(event, eventType)) {
        throw heap.createError("TypeError", 'The "event" argument must be an instance of Event');
      }
      if (getField(event, isDispatched) === true) {
        throw heap.refuse("a dispatch of an event that is already being dispatched");
      }
      dispatch(object, event);
      return getField(event, isPrevented) !== true;
    },
  });

  const createException = (message: JsValue, name: JsValue, prototype: JsObject) => {
    const exception = heap.createObject("Error", prototype);
    heap.addStack(exception);
    setField(exception, errorMessage, heap.toText(message));
    setField(exception, errorName, heap.toText(name));
    return exception;
  };

  const exceptionPrototype = addClass(DOMException, (args, prototype) => {
    if (args[1] instanceof JsObject) throw heap.refuse("a DOMException with options");
    return createException(
      args[0] === undefined ? "" : args[0],
      args[1] === undefined ? "Error" : args[1],
      prototype,
    );
  });
  addAccessors(exceptionPrototype, {
    name: (receiver) => getField(receiver, errorName),
    message: (receiver) => getField(receiver, errorMessage),
    code: (receiver) =>
      new DOMException(
        "",
        String(heap.toConcrete(getField(receiver, errorName), "a name that depends on the state")),
      ).code,
  });

  const getReason = (reason: JsValue) =>
    reason === undefined
      ? createException("This operation was aborted", "AbortError", exceptionPrototype)
      : reason;

  const createSignal = (hasAborted: boolean, reason: JsValue) => {
    const signal = initTarget(createOf(AbortSignal));
    setField(signal, isAborted, hasAborted);
    setField(signal, abortReason, reason);
    return signal;
  };

  const signals = addClass(AbortSignal, () => {
    throw heap.createError("TypeError", "Illegal constructor");
  });
  addAccessors(signals, {
    aborted: (receiver) => getField(receiver, isAborted),
    reason: (receiver) => getField(receiver, abortReason),
  });
  tools.addMethods(signals, {
    throwIfAborted: (receiver) => {
      if (getField(receiver, isAborted) !== true) return undefined;
      throw new Thrown(getField(receiver, abortReason), heap.node);
    },
  });
  tools.addMethods(heap.getHosted(AbortSignal, "AbortSignal"), {
    abort: (_receiver, args) => createSignal(true, getReason(args[0])),
  });

  const controllers = addClass(AbortController, (_args, prototype) => {
    const controller = heap.createObject("Object", prototype);
    setField(controller, ownSignal, createSignal(false, undefined));
    return controller;
  });
  addAccessors(controllers, { signal: (receiver) => getField(receiver, ownSignal) });
  tools.addMethods(controllers, {
    abort: (receiver, args) => {
      const signal = getField(receiver, ownSignal);
      const reason = getReason(args[0]);
      if (!hasField(signal, isAborted) || getField(signal, isAborted) === true) return undefined;
      setField(signal, isAborted, true);
      setField(signal, abortReason, reason);
      if (listOfType(signal, "abort").length > 0) {
        dispatch(signal, initEvent(createOf(Event), "abort", undefined));
      }
      return undefined;
    },
  });
};
