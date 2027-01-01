import { deepStrictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { parseModule } from "../../src";
import { TlaGraphError } from "../../src/errors";
import { convertStreamToBinary, decodeGraph, encodeGraph } from "../../src/graph-codec";
import { TokenLocation } from "../../src/source-location";
import {
  createSortedFunction,
  createTuple,
  createWrittenFunction,
  formatValue,
  getDomainInterval,
  getFunctionDomain,
  getPlainValues,
  PLAIN_VALUE_REVIVER,
  toFiniteFunction,
  valuesEqual,
  type Value,
} from "../../src/values";

describe("graphs", () => {
  it("read back with their keys in order, their objects shared, and their collections", () => {
    const shared = { line: 1, column: 2 };
    const graph = {
      first: shared,
      second: [shared, undefined, null, -1.5, 2 ** 40, "text", true, 10n],
      absent: undefined,
      map: new Map<unknown, unknown>([[shared, new Set(["a", 3])]]),
    };
    const decoded = decodeGraph(JSON.parse(JSON.stringify(encodeGraph(graph))));
    expect(decoded).toStrictEqual(graph);
    deepStrictEqual(decoded, graph);
    expect(Object.keys(decoded)).toEqual(["first", "second", "absent", "map"]);
    expect(decoded.second[0]).toBe(decoded.first);
    expect([...decoded.map.keys()][0]).toBe(decoded.first);
  });

  it("read back an object's own keys that name special properties", () => {
    const graph = [JSON.parse('{"__proto__": 1, "constructor": 2}'), { "a b": [3] }];
    const decoded = decodeGraph(JSON.parse(JSON.stringify(encodeGraph(graph))));
    expect(decoded).toStrictEqual(graph);
    deepStrictEqual(decoded, graph);
    expect(Object.getPrototypeOf(decoded[0])).toBe(Object.prototype);
    expect(Object.keys(decoded[0])).toEqual(["__proto__", "constructor"]);
  });

  it("read back objects whose keys join to the same text", () => {
    const graph = [{}, { "": 1 }, { "a\u0000b": 2 }, { a: 3, b: 4 }];
    expect(decodeGraph(encodeGraph(graph))).toStrictEqual(graph);
  });

  it("read back typed arrays", () => {
    const graph = [Int32Array.of(-1, 2), Uint32Array.of(2 ** 32 - 1), Uint8Array.of(0, 255)];
    expect(decodeGraph(JSON.parse(JSON.stringify(encodeGraph(graph))))).toStrictEqual(graph);
  });

  it("read back long typed arrays as views of the graph's bytes", () => {
    const long = Int32Array.from({ length: 5000 }, (_value, index) => index * 7919 - 2 ** 30);
    const graph = [Uint8Array.from({ length: 1999 }, (_value, index) => index % 256), long, long];
    const encoded = JSON.parse(JSON.stringify(encodeGraph(graph)));
    expect(encoded.stream.length).toBeLessThan(100);
    const decoded = readArray(decodeGraph(encoded));
    expect(decoded).toStrictEqual(graph);
    expect(decoded[1]).toBe(decoded[2]);
    expect(decoded[1].buffer).toBe(decoded[0].buffer);
  });

  it("propagate a failed property read on a typed array", () => {
    const failure = new Error("positions unavailable");
    const lines = Object.defineProperty(Int32Array.of(1), "source", {
      enumerable: true,
      get() {
        throw failure;
      },
    });
    expect(() => encodeGraph({ lines })).toThrow(failure);
  });

  it("read back a deferred value as its property is first read, sharing what the rest holds", () => {
    const shared = { line: 1 };
    const inner = { shared, list: [shared] };
    const first = { name: "a", body: { inner, own: [inner] } };
    const second = { name: "b", body: { shared, nested: { name: "c", body: [shared] } } };
    const graph = { first, second, kept: shared };
    const isDeferred = (_holder: object, key: string) => key === "body";
    const encoded = JSON.parse(JSON.stringify(encodeGraph(graph, isDeferred)));
    expect(encoded.tables[3]).toHaveLength(3);
    const decoded = decodeGraph(encoded);
    expect(decoded).toStrictEqual(graph);
    deepStrictEqual(decoded, graph);
    expect(decoded.first.body.inner.shared).toBe(decoded.kept);
    expect(decoded.first.body.own[0]).toBe(decoded.first.body.inner);
    expect(decoded.second.body.nested.body[0]).toBe(decoded.kept);
    expect(decoded.first.body).toBe(decoded.first.body);
    decoded.second.body = { shared, nested: { name: "d", body: [] } };
    expect(decoded.second.body.nested.name).toBe("d");
  });

  it("read back a module's locations, with the module's positions once", () => {
    const module = parseModule("---- MODULE M ----\nA == 1 + 2\nB == <<A, A>>\n====\n");
    const encoded = encodeGraph(module);
    const read = decodeGraph(JSON.parse(JSON.stringify(encoded)));
    deepStrictEqual(read, module);
    const getPlace = (location: (typeof module)["location"]) => [
      location.line,
      location.column,
      location.range,
    ];
    for (const [index, definition] of module.definitions.entries()) {
      const readDefinition = read.definitions[index];
      expect(getPlace(readDefinition.location)).toEqual(getPlace(definition.location));
      if (definition.kind === "Operator" && readDefinition.kind === "Operator") {
        expect(getPlace(readDefinition.body.location)).toEqual(getPlace(definition.body.location));
      }
    }
    expect(encoded.tables[1].filter((keys) => keys.includes("endColumns"))).toHaveLength(1);
  });

  it("load the texts and bytes of a deferred value and of a module's positions as they are first read", () => {
    const module = parseModule(
      `---- MODULE M ----\n${Array.from({ length: 900 }, (_value, index) => `A${index} == ${index} + 1`).join("\n")}\n====\n`,
    );
    const isDeferred = (_holder: object, key: string) => key === "body";
    const encoded = encodeGraph([module, { body: [module.location] }], isDeferred);
    const converted = convertStreamToBinary(encoded.stream, encoded.tables[3], encoded.tables[5]);
    const rawBytes = Uint8Array.from(atob(encoded.bytes ?? ""), (character) =>
      character.charCodeAt(0),
    );
    const [strings, shapes, numbers, , deferredShapes] = encoded.tables;
    const streamBytes = new Uint8Array(converted.bytes.length);
    const loadedRawBytes = new Uint8Array(rawBytes.length);
    const readStrings: string[] = [];
    let loadedCount = 0;
    let loadedRawCount = 0;
    const decoded = decodeGraph({
      tables: [
        [],
        shapes,
        numbers,
        converted.starts ?? [],
        deferredShapes,
        converted.lazyStarts ?? [],
      ],
      bytes: "",
      stream: "",
      streamBytes,
      isBinaryStream: true,
      rawBytes: loadedRawBytes,
      readString: (index) => {
        readStrings.push(strings[index]);
        return strings[index];
      },
      loadStream: (start, end) => {
        streamBytes.set(converted.bytes.subarray(start, end), start);
        loadedCount += end - start;
      },
      loadRawBytes: (start, end) => {
        loadedRawBytes.set(rawBytes.subarray(start, end), start);
        loadedRawCount += end - start;
      },
    });
    const read = readArray(decoded)[0];
    const readCount = loadedCount;
    expect(readCount).toBeLessThan(streamBytes.length);
    expect(readStrings).toContain("A899");
    expect(readStrings).not.toContain("+");
    const definition = read.definitions[899];
    expect(definition.body.kind).toBe("Apply");
    expect(readStrings).toContain("+");
    expect(loadedCount).toBeGreaterThan(readCount);
    expect(definition.body.location.line).toBe(901);
    expect(loadedRawCount).toBe(0);
    expect(definition.body.location.range?.end).toEqual({ line: 901, column: 15 });
    expect(loadedRawCount).toBeGreaterThan(0);
    expect(JSON.stringify(read)).toBe(JSON.stringify(module));
    expect(new Set(readStrings).size).toBe(readStrings.length);
  });

  it("read back every range of a module at the tokens of the module's positions", () => {
    const module = parseModule(
      readFileSync(
        join(import.meta.dirname, "../fixtures/typed-tier/car-talk/CarTalkPuzzle.tla"),
        "utf8",
      ),
    );
    const read = decodeGraph(JSON.parse(JSON.stringify(encodeGraph(module))));
    deepStrictEqual(read, module);
    const dump = JSON.stringify(read);
    expect(dump).toBe(JSON.stringify(module));
    expect(dump.match(/"bodyRange":\{"module"/g)?.length).toBeGreaterThan(10);
    if (!(read.location instanceof TokenLocation))
      throw new TlaGraphError("The module has no positions");
    read.location.table.endColumns.fill(0);
    expect(JSON.stringify(read)).not.toBe(dump);
  });

  it("reject what JSON can't hold", () => {
    expect(() => encodeGraph({ value: Number.NaN })).toThrow(TlaGraphError);
    expect(() => encodeGraph({ value: new Date(0) })).toThrow(TlaGraphError);
  });

  it("reject a negative zero instead of storing zero", () => {
    expect(() => encodeGraph({ value: -0 })).toThrow("A graph can't hold the number -0");
  });
});

const readArray = (decoded: unknown) => {
  if (!Array.isArray(decoded)) throw new TlaGraphError("The graph holds no array");
  return decoded;
};

describe("values in a graph", () => {
  const tuple = createTuple([1, 2, 3]);
  const values: Value[] = [
    tuple,
    createWrittenFunction([
      ["b", tuple],
      ["a", 1],
    ]),
    "text",
    true,
  ];
  const readValues = (written: Value[]): Value[] =>
    readArray(
      decodeGraph(
        JSON.parse(JSON.stringify(encodeGraph(getPlainValues(written)))),
        PLAIN_VALUE_REVIVER,
      ),
    );
  const read = readValues(values);

  it("read back equal, printed alike, and shared", () => {
    for (let index = 0; index < read.length; index++) {
      const value = read[index];

      expect(valuesEqual(value, values[index])).toBe(true);
      expect(formatValue(value)).toBe(formatValue(values[index]));
    }
    expect(toFiniteFunction(read[1]).range[1]).toBe(read[0]);
  });

  it("keep the domain 1..n of a tuple as an interval", () => {
    expect(getDomainInterval(toFiniteFunction(read[0]).domain)).toEqual(
      getDomainInterval(tuple.domain),
    );
  });

  it("keep the interval that a function's domain starts at 0 from", () => {
    const zeroBased = createSortedFunction(
      getFunctionDomain({ kind: "Interval", low: 0, high: 2 }),
      [5, 6, 7],
    );
    const [readFunction] = readValues([zeroBased]);
    expect([
      formatValue(readFunction),
      getDomainInterval(toFiniteFunction(readFunction).domain),
    ]).toEqual([formatValue(zeroBased), { kind: "Interval", low: 0, high: 2 }]);
  });

  it("keep a domain 1..n that values share as an interval wherever they hold it", () => {
    const shared = readValues([createTuple([1, 2]), createTuple([3, 4])]);
    for (const value of shared) {
      expect(getDomainInterval(toFiniteFunction(value).domain)).toEqual({
        kind: "Interval",
        low: 1,
        high: 2,
      });
    }
  });
});
