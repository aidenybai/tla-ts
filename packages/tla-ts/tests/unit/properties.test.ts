import { gen, property } from "@anomaly/tear/pbt";
import { createVitestPropTest } from "@anomaly/tear/pbt/vitest";
import { describe, expect, it } from "vite-plus/test";
import { TlaGraphError } from "../../src/errors";
import { decodeGraph, encodeGraph } from "../../src/graph-codec";
import { getHashMapOrder, getJavaHashCode, getLongHash } from "../../src/java-hash";
import { decodeJavaUtf8, parseJavaDouble, trimJava } from "../../src/java-string";
import { readJson, type JsonElement } from "../../src/json-reader";

const propTest = createVitestPropTest(it);

const text = gen.string({ maxLength: 12 });

const storedNumber = gen
  .float64()
  .filter((value) => Number.isFinite(value) && !Object.is(value, -0));

const jsonValue = gen.recursive<unknown>(
  gen.oneOf(gen.constant(null), gen.bool(), gen.int({ min: -1000, max: 1000 }), storedNumber, text),
  (self) =>
    gen.oneOf(gen.array(self, { maxLength: 4 }), gen.dictionary(text, self, { maxLength: 4 })),
);

const getPlainJson = (element: JsonElement): unknown => {
  if (element instanceof Map) {
    return Object.fromEntries(
      [...element].map((entry) => [entry[0], getPlainJson(entry[1])] as const),
    );
  }
  if (Array.isArray(element)) return element.map((item) => getPlainJson(item));
  return element !== null && typeof element === "object" ? Number(element.literal) : element;
};

const graphValue = gen.recursive<unknown>(
  gen.oneOf(
    gen.constant(undefined),
    gen.constant(null),
    gen.bool(),
    gen.int({ min: -5, max: 5 }),
    storedNumber,
    gen.tuple(gen.int64(), gen.int64()).map((halves) => halves[0] * halves[1]),
    text,
    gen
      .array(gen.int({ min: -(2 ** 31), max: 2 ** 31 - 1 }), { maxLength: 4 })
      .map((numbers) => new Int32Array(numbers)),
    gen
      .array(gen.int({ min: 0, max: 255 }), { maxLength: 4 })
      .map((numbers) => new Uint8Array(numbers)),
  ),
  (self) =>
    gen.oneOf(
      gen.array(self, { maxLength: 4 }),
      gen.dictionary(text, self, { maxLength: 4 }),
      gen.array(gen.tuple(self, self), { maxLength: 3 }).map((entries) => new Map(entries)),
      gen.array(self, { maxLength: 3 }).map((items) => new Set(items)),
    ),
);

describe("property: JSON reader", () => {
  propTest(
    "reads what JSON.stringify writes",
    property(jsonValue, gen.int({ min: 0, max: 3 }), (value, indent) => {
      expect(getPlainJson(readJson(JSON.stringify(value, undefined, indent)))).toEqual(value);
    }),
  );
});

describe("property: graph codec", () => {
  propTest(
    "decodes what it encodes",
    property(graphValue, (value) => {
      expect(decodeGraph(encodeGraph(value))).toEqual(value);
    }),
  );

  propTest(
    "survives a JSON round trip of the encoded graph",
    property(graphValue, (value) => {
      expect(decodeGraph(JSON.parse(JSON.stringify(encodeGraph(value))))).toEqual(value);
    }),
  );

  propTest(
    "stores a number exactly or refuses it",
    property(gen.float64(), (value) => {
      if (Number.isFinite(value) && !Object.is(value, -0)) {
        expect(decodeGraph(encodeGraph([value]))).toStrictEqual([value]);
      } else expect(() => encodeGraph([value])).toThrow(TlaGraphError);
    }),
  );

  propTest(
    "keeps one object for a value held twice",
    property(graphValue, (value) => {
      const holder = { first: [value], second: [value] };
      const decoded = decodeGraph(encodeGraph({ left: holder.first, right: holder.first }));
      expect(decoded).toEqual({ left: holder.first, right: holder.first });
      if (typeof decoded !== "object" || decoded === null) throw new Error("not an object");
      expect(Reflect.get(decoded, "left")).toBe(Reflect.get(decoded, "right"));
    }),
  );
});

describe("property: Java hashes", () => {
  propTest(
    "hashes a concatenation as Java's polynomial does",
    property(text, text, (left, right) => {
      let power = 1;
      for (let index = 0; index < right.length; index++) power = Math.imul(power, 31);
      expect(getJavaHashCode(left + right)).toBe(
        (Math.imul(getJavaHashCode(left), power) + getJavaHashCode(right)) | 0,
      );
    }),
  );

  propTest(
    "folds a long's halves",
    property(gen.int64(), (value) => {
      const low = Number(BigInt.asIntN(32, value));
      const high = Number(BigInt.asIntN(32, value >> 32n));
      expect(getLongHash(value)).toBe(low ^ high);
    }),
  );

  propTest(
    "orders each distinct key once, by bucket",
    property(gen.array(gen.int({ min: -40, max: 40 }), { maxLength: 30 }), (keys) => {
      const ordered = getHashMapOrder(keys, (key) => key);
      expect(ordered.toSorted((left, right) => left - right)).toEqual(
        [...new Set(keys)].toSorted((left, right) => left - right),
      );
      expect(getHashMapOrder(ordered, (key) => key)).toEqual(ordered);
    }),
  );
});

describe("property: Java strings", () => {
  const padding = gen.stringOf(gen.constantFrom(" ", "\t", "\n", "\0", "\u001f"), {
    maxLength: 3,
  });

  propTest(
    "trims to the same text however it is padded",
    property(text, padding, padding, (value, before, after) => {
      const trimmed = trimJava(value);
      expect(trimJava(`${before}${value}${after}`)).toBe(trimmed);
      expect(value).toContain(trimmed);
      expect(trimmed === "" || trimmed.charCodeAt(0) > 0x20).toBe(true);
      expect(trimmed === "" || trimmed.charCodeAt(trimmed.length - 1) > 0x20).toBe(true);
    }),
  );

  propTest(
    "parses every double it can print",
    property(
      gen.float64(),
      padding,
      gen.constantFrom("", "d", "D", "f"),
      (value, before, suffix) => {
        const printed = Object.is(value, -0) ? "-0.0" : String(value);
        expect(parseJavaDouble(`${before}${printed}${suffix}`)).toBe(value);
      },
    ),
  );

  propTest(
    "parses a hexadecimal double as its mantissa times a power of two",
    property(
      gen.int({ min: 0, max: 0xfffff }),
      gen.int({ min: -20, max: 20 }),
      gen.bool(),
      (mantissa, exponent, isNegative) => {
        const parsed = parseJavaDouble(
          `${isNegative ? "-" : ""}0x${mantissa.toString(16)}p${exponent}`,
        );
        expect(parsed).toBe((isNegative ? -1 : 1) * mantissa * 2 ** exponent);
      },
    ),
  );

  propTest(
    "decodes well-formed UTF-8 to the string it encodes",
    property(gen.string({ maxLength: 20, charset: "unicode" }), (value) => {
      const wellFormed = value.toWellFormed();
      expect(decodeJavaUtf8(new TextEncoder().encode(wellFormed))).toBe(wellFormed);
    }),
  );

  propTest(
    "decodes any bytes after well-formed text without losing the text",
    property(
      gen.string({ maxLength: 6, charset: "unicode" }),
      gen.array(gen.int({ min: 0, max: 255 }), { maxLength: 12 }),
      (value, bytes) => {
        const wellFormed = value.toWellFormed();
        const head = new TextEncoder().encode(wellFormed);
        const decoded = decodeJavaUtf8(Uint8Array.of(...head, ...bytes));
        expect(decoded.startsWith(wellFormed)).toBe(true);
        expect(decoded.length - wellFormed.length).toBeLessThanOrEqual(bytes.length);
        expect(decoded.isWellFormed()).toBe(true);
      },
    ),
  );
});
