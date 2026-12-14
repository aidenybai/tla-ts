export const formatCanonical = (value: unknown): string => {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "number:NaN";
    if (Object.is(value, -0)) return "number:-0";
    if (value === Infinity) return "number:Infinity";
    if (value === -Infinity) return "number:-Infinity";
    return `number:${String(value)}`;
  }
  if (typeof value === "bigint") return `bigint:${String(value)}`;
  if (typeof value === "string") return `string:${JSON.stringify(value)}`;
  if (typeof value === "boolean") return `boolean:${String(value)}`;
  if (typeof value === "symbol") return `symbol:${String(value)}`;
  if (typeof value === "function") return `function:${value.name}`;
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let index = 0; index < value.length; index++) {
      parts.push(index in value ? formatCanonical(value[index]) : "hole");
    }
    return `array:[${parts.join(",")}]`;
  }
  const entries = Object.entries(value)
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))
    .map((entry) => `${JSON.stringify(entry[0])}:${formatCanonical(entry[1])}`);
  return `object:{${entries.join(",")}}`;
};

export const parseCanonical = (text: string): unknown => {
  let cursor = 0;
  const read = (token: string) => {
    if (text.startsWith(token, cursor)) {
      cursor += token.length;
      return;
    }
    throw new Error(
      `Expected ${JSON.stringify(token)} at ${cursor} in ${text.slice(cursor, cursor + 20)}`,
    );
  };
  const readString = (): string => {
    const start = cursor;
    read('"');
    let isEscaping = false;
    while (cursor < text.length) {
      const character = text[cursor++];
      if (isEscaping) {
        isEscaping = false;
        continue;
      }
      if (character === "\\") {
        isEscaping = true;
        continue;
      }
      if (character === '"') return JSON.parse(text.slice(start, cursor));
    }
    throw new Error(`Expected a closing quote at ${cursor} in ${text.slice(start, start + 20)}`);
  };
  const readValue = (): unknown => {
    if (text.startsWith("array:[", cursor)) {
      cursor += "array:[".length;
      const items: unknown[] = [];
      if (text[cursor] === "]") {
        cursor++;
        return items;
      }
      for (;;) {
        if (text.startsWith("hole", cursor)) {
          cursor += "hole".length;
          items.length += 1;
        } else items.push(readValue());
        if (text[cursor] === ",") {
          cursor++;
          continue;
        }
        read("]");
        return items;
      }
    }
    if (text.startsWith("object:{", cursor)) {
      cursor += "object:{".length;
      const object: Record<string, unknown> = {};
      if (text[cursor] === "}") {
        cursor++;
        return object;
      }
      for (;;) {
        const key = readString();
        read(":");
        Object.defineProperty(object, key, {
          value: readValue(),
          enumerable: true,
          configurable: true,
          writable: true,
        });
        if (text[cursor] === ",") {
          cursor++;
          continue;
        }
        read("}");
        return object;
      }
    }
    if (text.startsWith("string:", cursor)) {
      cursor += "string:".length;
      return readString();
    }
    if (text.startsWith("number:", cursor)) {
      cursor += "number:".length;
      for (const [name, value] of [
        ["-Infinity", -Infinity],
        ["Infinity", Infinity],
        ["NaN", NaN],
        ["-0", -0],
      ] as const) {
        if (text.startsWith(name, cursor)) {
          cursor += name.length;
          return value;
        }
      }
      const start = cursor;
      while (cursor < text.length && !",]}".includes(text[cursor])) cursor++;
      return Number(text.slice(start, cursor));
    }
    if (text.startsWith("bigint:", cursor)) {
      cursor += "bigint:".length;
      const start = cursor;
      while (cursor < text.length && !",]}".includes(text[cursor])) cursor++;
      return BigInt(text.slice(start, cursor));
    }
    if (text.startsWith("boolean:true", cursor)) {
      cursor += "boolean:true".length;
      return true;
    }
    if (text.startsWith("boolean:false", cursor)) {
      cursor += "boolean:false".length;
      return false;
    }
    if (text.startsWith("undefined", cursor)) {
      cursor += "undefined".length;
      return undefined;
    }
    if (text.startsWith("null", cursor)) {
      cursor += "null".length;
      return null;
    }
    if (text.startsWith("symbol:", cursor)) {
      cursor += "symbol:".length;
      const start = cursor;
      while (cursor < text.length && !",]}".includes(text[cursor])) cursor++;
      return Symbol(text.slice(start, cursor).replace(/^Symbol\((.*)\)$/, "$1"));
    }
    throw new Error(`Expected a value at ${cursor} in ${text.slice(cursor, cursor + 20)}`);
  };
  const value = readValue();
  if (cursor !== text.length)
    throw new Error(`Expected the end at ${cursor} in ${text.slice(cursor, cursor + 20)}`);
  return value;
};
