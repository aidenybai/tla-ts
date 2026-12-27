import { Buffer } from "node:buffer";
import {
  Alias,
  Document,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  Pair,
  parse,
  parseDocument,
  Scalar,
  stringify,
  visit,
  visitAsync,
  type Tags,
} from "yaml";

const getOutcome = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    return error instanceof Error ? error.message.split("\n")[0] : String(error);
  }
};

const show = (value: unknown) =>
  value instanceof Map || value instanceof Set
    ? JSON.stringify([...value])
    : (JSON.stringify(value) ?? "undefined");

const isRowKept = (row: Row) => show(getOutcome(row[0])) === show(row[1]);

type Row = readonly [run: () => unknown, outcome: unknown];

const SHARED = { a: 1 };
const LOOP: unknown[] = [];
LOOP.push(LOOP);

const NO_COLLECTION = "Expected a YAML collection as document contents";
const NO_PATH = "Expected YAML collection at a. Remaining path: x";

const getMap = () => {
  const map: unknown = parseDocument("a: 1\nb: 2\n").contents;
  if (!isMap(map)) throw new Error("no map");
  return map;
};

const getList = () => {
  const list: unknown = parseDocument("[a, b]\n").contents;
  if (!isSeq(list)) throw new Error("no list");
  return list;
};

const UPPER: Tags = [
  {
    tag: "!up",
    identify: (value) => value === "UP",
    resolve: (value: string) => value.toUpperCase(),
    stringify: () => "up",
  },
];

const SHARING: readonly Row[] = [
  [() => stringify([SHARED, SHARED]), "- &a1\n  a: 1\n- *a1\n"],
  [() => stringify([SHARED, SHARED], { aliasDuplicateObjects: false }), "- a: 1\n- a: 1\n"],
  [() => stringify([SHARED, SHARED], { anchorPrefix: "id" }), "- &id1\n  a: 1\n- *id1\n"],
  [() => stringify(LOOP), "&a1\n- *a1\n"],
  [() => parse("- &a [1]\n- *a\n", { maxAliasCount: 0 }), "Alias resolution is disabled"],
  [
    () =>
      parse("a: &a [1,1,1]\nb: &b [*a,*a,*a]\nc: &c [*b,*b,*b]\nd: [*c,*c,*c]\n", {
        maxAliasCount: 8,
      }),
    "Excessive alias count indicates a resource exhaustion attack",
  ],
  [
    () => {
      const seen: unknown[] = [];
      parseDocument("- &a 1\n- *a\n").toJS({
        onAnchor: (value, count) => seen.push([value, count]),
      });
      return seen;
    },
    [[1, 2]],
  ],
  [() => new Alias("a").toString(), "*a"],
  [
    () => {
      const doc = new Document([1]);
      doc.add(new Alias("q"));
      return doc.toString();
    },
    "Unresolved alias (the anchor must be set before the alias): q",
  ],
  [
    () => {
      const doc = new Document(1);
      if (isScalar(doc.contents)) doc.contents.anchor = "a b";
      return doc.toString();
    },
    'Anchor must not contain whitespace or control characters: "a b"',
  ],
  [() => Reflect.set(new Alias("a"), "tag", "x"), "Alias nodes cannot have tags"],
  [() => new Alias("a").toJSON(), { source: "a" }],
];

const REVIVING: readonly Row[] = [
  [
    () =>
      parse("a: [1, 2]\nb: {c: 3}\nd: x\n", (_key: unknown, value: unknown) =>
        value === "x" ? undefined : typeof value === "number" ? value * 2 : value,
      ),
    { a: [2, 4], b: { c: 6 } },
  ],
  [
    () =>
      parse(
        "? 1\n: 2\n? 3\n: 4\n",
        (_key: unknown, value: unknown) => (value === 2 ? undefined : value === 4 ? 5 : value),
        {
          mapAsMap: true,
        },
      ),
    [[3, 5]],
  ],
  [
    () =>
      parse(
        "!!set {1, 2, 3}",
        (_key: unknown, value: unknown) => (value === 1 ? undefined : value === 2 ? 9 : value),
        {
          version: "1.1",
        },
      ),
    [3, 9],
  ],
  [() => parse("[12, 0x10, 1.5]", { intAsBigInt: true }).map(String), ["12", "16", "1.5"]],
  [() => [...parse("!!binary AQID", { version: "1.1" })], [1, 2, 3]],
  [() => stringify(Buffer.from([1, 2, 3]), { version: "1.1" }), "!!binary |-\nAQID\n"],
  [() => stringify(new Set(["a", "b"]), { version: "1.1" }), "!!set\n? a\n? b\n"],
  [() => parse("!!set\n? a\n? b\n", { version: "1.1" }), ["a", "b"]],
  [
    () => parse("!!omap\n- a: 1\n- b: 2\n", { version: "1.1" }),
    [
      ["a", 1],
      ["b", 2],
    ],
  ],
  [
    () => parse("!!omap\n- a: 1\n- a: 2\n", { version: "1.1" }),
    "Ordered maps must not include duplicate keys: a at line 1, column 1:",
  ],
  [
    () => stringify({ a: new Date(0), b: new Date(1_000_000_000_005) }, { version: "1.1" }),
    "a: 1970-01-01\nb: 2001-09-09T01:46:40.005Z\n",
  ],
  [() => stringify(new Date(0)), "1970-01-01T00:00:00.000Z\n"],
  [
    () => String(parseDocument("- 1:30\n- -1:30:15.5\n", { version: "1.1" })),
    "- 01:30\n- -01:30:15.5\n",
  ],
  [() => parse("!up a", { customTags: UPPER }), "A"],
  [() => stringify("UP", { customTags: (tags) => UPPER.concat(tags) }), "!up up\n"],
  [() => parse("!!binary AQID", { resolveKnownTags: false, logLevel: "error" }), "AQID"],
];

const EDITS: readonly Row[] = [
  [
    () => {
      const doc = parseDocument("a: 1\n");
      doc.setIn(["b", "c", 0], 5);
      doc.addIn(["n", "o"], { key: "p", value: 1 });
      return doc.toString();
    },
    "a: 1\nb:\n  c:\n    - 5\nn:\n  o:\n    key: p\n    value: 1\n",
  ],
  [() => parseDocument("a: 1\n").setIn(["a", "x"], 1), NO_PATH],
  [() => parseDocument("a: 1\n").addIn(["a", "x"], 1), NO_PATH],
  [() => parseDocument("a: 1\n").deleteIn(["a", "x"]), NO_PATH],
  [() => new Document("text").set("a", 1), NO_COLLECTION],
  [() => new Document("text").add(1), NO_COLLECTION],
  [() => new Document("text").delete("a"), NO_COLLECTION],
  [
    () => {
      const doc = new Document("text");
      return [
        doc.get("a"),
        doc.getIn([]),
        doc.has("a"),
        doc.hasIn([]),
        doc.hasIn(["a"]),
        doc.getIn(["a"]),
        doc.deleteIn([]),
        doc.deleteIn([]),
      ];
    },
    [undefined, "text", false, true, false, undefined, true, false],
  ],
  [
    () => {
      const doc = new Document(null);
      doc.contents = null;
      doc.setIn(["x", "y"], 1);
      const text = doc.toString();
      doc.contents = null;
      doc.set("z", 1);
      doc.setIn([], 3);
      return text + doc.toString();
    },
    "x:\n  y: 1\n3\n",
  ],
  [
    () => {
      const map = getMap();
      map.add({ key: "c", value: 3 });
      map.add(new Pair("a", 9), true);
      return [map.get("zz"), map.has("c"), map.delete("zz"), String(map), map.toJSON()];
    },
    [undefined, true, false, '{"a":9,"b":2,"c":3}', { a: 9, b: 2, c: 3 }],
  ],
  [() => getMap().add(new Pair("a", 1)), "Key a already set"],
  [
    () => {
      const list = getList();
      list.set(1, "c");
      list.set("0", "z");
      return [
        list.toJSON(),
        list.get("q"),
        list.has(5),
        list.delete("q"),
        list.delete(0),
        String(list),
      ];
    },
    [["z", "c"], undefined, false, false, true, '["c"]'],
  ],
  [() => getList().set("q", 1), "Expected a valid index, not q."],
  [
    () => {
      const doc = parseDocument("a: &q [1]\nb: *q\n");
      const counts: number[] = [];
      const list = doc.get("a");
      if (!isSeq(list)) return "no list";
      const items = list.toJS(doc, {
        onAnchor: (_value, count) => counts.push(count),
        reviver: (_key: unknown, value: unknown) => value,
      });
      return [items, [...doc.toJS({ mapAsMap: true })], counts];
    },
    [
      [1],
      [
        ["a", [1]],
        ["b", [1]],
      ],
      [1],
    ],
  ],
  [
    () => Reflect.apply(Scalar.prototype.toJS, new Scalar(1), [{}]),
    "A document argument is required",
  ],
];

const PRINTS: readonly Row[] = [
  [
    () => {
      const doc = new Document({ a: true, b: "yes" });
      doc.setSchema("1.1", { customTags: ["binary"] });
      const text = doc.toString();
      doc.setSchema(null, { schema: doc.schema });
      doc.setSchema("1.2");
      return text + doc.toString();
    },
    'a: true\nb: "yes"\na: true\nb: yes\n',
  ],
  [
    () => new Document(1).setSchema(null),
    "With a null YAML version, the { schema: Schema } option is required",
  ],
  [
    () => Reflect.apply(Document.prototype.setSchema, new Document(1), ["3"]),
    "Expected '1.1', '1.2' or null as first argument, but found: \"3\"",
  ],
  [() => parseDocument("a: [").toString(), "Document with errors cannot be stringified"],
  [
    () => new Document(1).toString({ indent: 0 }),
    '"indent" option must be a positive integer, not 0',
  ],
  [() => new Document().createNode(1, { tag: "!x" }), "Tag !x not found"],
  [
    () =>
      String(
        new Document([["a", 1]], { version: "1.1" }).createNode([["a", 1]], { tag: "!!omap" }).tag,
      ),
    "tag:yaml.org,2002:omap",
  ],
  [
    () => {
      const doc = new Document({});
      doc.set("a", doc.createNode([1], { flow: true }));
      return doc.toString();
    },
    "a: [ 1 ]\n",
  ],
  [
    () =>
      stringify(
        { b: 1, a: { d: 1, c: 2 } },
        { sortMapEntries: (left, right) => (String(left.key) < String(right.key) ? 1 : -1) },
      ),
    "b: 1\na:\n  d: 1\n  c: 2\n",
  ],
  [
    () => stringify(new Map([[{ a: 1 }, 1]]), { simpleKeys: true }),
    "With simple keys, collection cannot be used as a key value",
  ],
  [
    () => stringify({ ["k".repeat(1100)]: 1 }, { simpleKeys: true }),
    "With simple keys, single line scalar must not span more than 1024 characters",
  ],
  [() => stringify({ ["k".repeat(1100)]: 1 }).slice(0, 3), "? k"],
  [() => stringify(new Pair("a", 1)), "a: 1\n"],
  [() => stringify([new Boolean(true), Object(2), Object("b")]), "- true\n- 2\n- b\n"],
  [() => stringify("a", 20), "a\n"],
  [() => stringify([1], null, "   "), "- 1\n"],
  [() => parse("a: 1\nb: 2", { logLevel: "silent" }), { a: 1, b: 2 }],
  [() => parse("a: [", { logLevel: "silent" }), { a: [] }],
];

const VISITS: readonly Row[] = [
  [
    () => {
      const doc = parseDocument("a: 1\nb: 2\n");
      visit(doc, {
        Pair: (_key, pair) =>
          isScalar(pair.key) && pair.key.value === "a" ? new Pair("z", 3) : undefined,
        Scalar: (key) => (key === "value" ? visit.REMOVE : undefined),
      });
      return doc;
    },
    { z: 3, b: null },
  ],
  [
    () => {
      const doc = parseDocument("a\n");
      visit(doc, () => visit.REMOVE);
      return doc.contents;
    },
    null,
  ],
  [
    () => {
      const values: unknown[] = [];
      visit(parseDocument("[1, 2, 3]").contents, {
        Scalar: (key, node) => {
          values.push(node.value);
          return key === 0 ? 2 : undefined;
        },
      });
      return values;
    },
    [1, 3],
  ],
  [
    () => {
      const doc = parseDocument("a: 1\n");
      visit(doc, {
        Scalar: (key, node) =>
          node.value === 1 || node.value === "a" ? new Scalar(`${String(key)}!`) : undefined,
      });
      visit(doc, {
        Map: (_key, node) => (node.items.length === 1 ? new Scalar("map") : undefined),
      });
      return doc;
    },
    "map",
  ],
];

const runAsyncVisits = async () => {
  const doc = parseDocument("a: 1\nb: [2, 3]\nc: &x 4\nd: *x\n");
  const values: unknown[] = [];
  await visitAsync(doc, {
    Pair: async (_key, pair) =>
      isScalar(pair.key) && pair.key.value === "a"
        ? new Pair(new Scalar("z"), new Scalar(5))
        : undefined,
    Scalar: async (key, node) => {
      values.push(node.value);
      if (node.value === 2) return 2;
      return key === "key" && node.value === "c" ? visitAsync.REMOVE : undefined;
    },
    Alias: async (_key, node) => (isAlias(node) ? new Scalar("alias") : undefined),
  });
  const root = parseDocument("a\n");
  await visitAsync(root, async () => visitAsync.REMOVE);
  const list = parseDocument("[1]\n");
  await visitAsync(list.contents, { Seq: async () => void values.push("seq") });
  await visitAsync(list, async (_key, node) => (isSeq(node) ? new Scalar("new") : undefined));
  return show([values, doc, root.contents, list]);
};
type Part = 0 | 1 | 2 | 3 | 4;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 0 };

let part: Part = 0;
let isRowRight = true;
let isAsyncRight = true;

export const readTable = async () => {
  isRowRight = [SHARING, REVIVING, EDITS, PRINTS, VISITS][part].every(isRowKept);
  isAsyncRight =
    (await runAsyncVisits()) ===
    '[["z",5,"b",2,"c",4,"d","alias","seq"],{"z":5,"b":[2,3],"":4,"d":"alias"},null,"new"]';
  part = NEXT[part];
};

export const isTableKept = () => isRowRight;

export const isAsyncVisitKept = () => isAsyncRight;
