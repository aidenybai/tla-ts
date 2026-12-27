import type { Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import { createDataProperty, JsObject, type JsValue } from "./values";

/** Adds URL, whose text the host parses. */
export const addUrls = (heap: Heap, tools: Tools) => {
  const href = heap.createPrivateName("href");

  const readUrl = (value: JsValue): URL => {
    const property = value instanceof JsObject ? value.properties.get(href) : undefined;
    if (property?.kind !== "data") {
      throw heap.createError("TypeError", "Receiver must be an instance of class URL");
    }
    return new URL(heap.toText(heap.resolve(property.value)));
  };

  const parse = (args: readonly JsValue[]) => {
    const input = heap.toText(args[0]);
    const base = args[1] === undefined ? undefined : heap.toText(args[1]);
    return tools.runHost("URL", () => new URL(input, base));
  };

  const createUrl = (url: URL, prototype: JsObject) => {
    const created = heap.createObject("Object", prototype);
    created.properties.set(href, createDataProperty(url.href));
    return created;
  };

  const urls = tools.addConstructor(
    "URL",
    1,
    tools.constructOnly("URL", (args, newPrototype) => createUrl(parse(args), newPrototype)),
    URL,
  );
  const canParse = (args: readonly JsValue[]) =>
    URL.canParse(heap.toText(args[0]), args[1] === undefined ? undefined : heap.toText(args[1]));

  tools.addMethods(urls.constructor, {
    canParse: (_receiver, args) => canParse(args),
    parse: (_receiver, args) =>
      canParse(args) ? createUrl(parse(args), heap.getPrototype("URL")) : null,
  });
  for (const [name, descriptor] of Object.entries(
    Object.getOwnPropertyDescriptors(URL.prototype),
  )) {
    const get = descriptor.get;
    const set = descriptor.set;
    if (get === undefined || name === "searchParams") continue;
    urls.prototype.properties.set(name, {
      kind: "accessor",
      get: heap.createFunction(`get ${name}`, 0, (receiver) =>
        tools.fromHost(Reflect.apply(get, readUrl(receiver), [])),
      ),
      set:
        set === undefined
          ? undefined
          : heap.createFunction(`set ${name}`, 1, (receiver, args) => {
              const url = readUrl(receiver);
              const text = heap.toText(args[0]);
              tools.runHost(name, () => Reflect.apply(set, url, [text]));
              if (receiver instanceof JsObject) {
                heap.setProperty(receiver, href, createDataProperty(url.href));
              }
              return undefined;
            }),
      isEnumerable: true,
      isConfigurable: true,
    });
  }
  tools.addMethods(urls.prototype, {
    toString: (receiver: JsValue) => readUrl(receiver).href,
    toJSON: (receiver: JsValue) => readUrl(receiver).href,
  });
};
