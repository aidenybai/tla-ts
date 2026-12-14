export const formatCanonical = (value: unknown): string => {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  const type = typeof value;
  if (type === "number") {
    if (Number.isNaN(value as number)) return "number:NaN";
    if (Object.is(value, -0)) return "number:-0";
    if (value === Infinity) return "number:Infinity";
    if (value === -Infinity) return "number:-Infinity";
    return `number:${String(value)}`;
  }
  if (type === "bigint") return `bigint:${String(value)}`;
  if (type === "string") return `string:${JSON.stringify(value)}`;
  if (type === "boolean") return `boolean:${String(value)}`;
  if (type === "symbol") return `symbol:${String(value)}`;
  if (type === "function") return `function:${(value as () => void).name}`;
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let index = 0; index < value.length; index++) {
      parts.push(index in value ? formatCanonical(value[index]) : "hole");
    }
    return `array:[${parts.join(",")}]`;
  }
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${formatCanonical((value as Record<string, unknown>)[key])}`);
  return `object:{${entries.join(",")}}`;
};

export const parseCanonical = (text: string): unknown => {
  let at = 0;
  const fail = (expected: string): never => {
    throw new Error(`Expected ${expected} at ${at} in ${text.slice(at, at + 20)}`);
  };
  const expect = (token: string) => {
    if (text.startsWith(token, at)) return (at += token.length);
    fail(JSON.stringify(token));
  };
  const parseString = (): string => {
    const start = at;
    expect('"');
    let escape = false;
    while (at < text.length) {
      const character = text[at++];
      if (escape) {
        escape = false;
        continue;
      }
      if (character === "\\") {
        escape = true;
        continue;
      }
      if (character === '"') return JSON.parse(text.slice(start, at)) as string;
    }
    return fail("a closing quote");
  };
  const parseValue = (): unknown => {
    if (text.startsWith("array:[", at)) {
      at += "array:[".length;
      const items: unknown[] = [];
      if (text[at] === "]") {
        at++;
        return items;
      }
      for (;;) {
        if (text.startsWith("hole", at)) {
          at += "hole".length;
          items.length += 1;
        } else items.push(parseValue());
        if (text[at] === ",") {
          at++;
          continue;
        }
        expect("]");
        return items;
      }
    }
    if (text.startsWith("object:{", at)) {
      at += "object:{".length;
      const object: Record<string, unknown> = {};
      if (text[at] === "}") {
        at++;
        return object;
      }
      for (;;) {
        const key = parseString() as string;
        expect(":");
        Object.defineProperty(object, key, {
          value: parseValue(),
          enumerable: true,
          configurable: true,
          writable: true,
        });
        if (text[at] === ",") {
          at++;
          continue;
        }
        expect("}");
        return object;
      }
    }
    if (text.startsWith("string:", at)) {
      at += "string:".length;
      return parseString();
    }
    if (text.startsWith("number:", at)) {
      at += "number:".length;
      for (const [name, value] of [
        ["-Infinity", -Infinity],
        ["Infinity", Infinity],
        ["NaN", NaN],
        ["-0", -0],
      ] as const) {
        if (text.startsWith(name, at)) {
          at += name.length;
          return value;
        }
      }
      const start = at;
      while (at < text.length && !",]}".includes(text[at])) at++;
      return Number(text.slice(start, at));
    }
    if (text.startsWith("bigint:", at)) {
      at += "bigint:".length;
      const start = at;
      while (at < text.length && !",]}".includes(text[at])) at++;
      return BigInt(text.slice(start, at));
    }
    if (text.startsWith("boolean:true", at)) {
      at += "boolean:true".length;
      return true;
    }
    if (text.startsWith("boolean:false", at)) {
      at += "boolean:false".length;
      return false;
    }
    if (text.startsWith("undefined", at)) {
      at += "undefined".length;
      return undefined;
    }
    if (text.startsWith("null", at)) {
      at += "null".length;
      return null;
    }
    if (text.startsWith("symbol:", at)) {
      at += "symbol:".length;
      const start = at;
      while (at < text.length && !",]}".includes(text[at])) at++;
      return Symbol(text.slice(start, at).replace(/^Symbol\((.*)\)$/, "$1"));
    }
    return fail("a value");
  };
  const value = parseValue();
  if (at !== text.length) fail("the end");
  return value;
};
