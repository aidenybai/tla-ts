import {
  Alias,
  CST,
  Composer,
  Document,
  isAlias,
  isCollection,
  isDocument,
  isMap,
  isNode,
  isPair,
  isScalar,
  isSeq,
  LineCounter,
  Pair,
  parseAllDocuments,
  parseDocument,
  Parser,
  Scalar,
  Schema,
  stringify,
  visit,
  visitAsync,
  YAMLError,
  YAMLMap,
  YAMLParseError,
  YAMLSeq,
  YAMLWarning,
} from "yaml";

const SOURCE = "# top\na: 1 # one\n\nb:\n  - x\n  - &y [2, 3]\nc: *y\n";

const areEqual = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const isEditKept = () => {
  const doc = parseDocument(SOURCE);
  if (doc.toString() !== SOURCE.replace("[2, 3]", "[ 2, 3 ]")) return false;
  doc.set("a", 5);
  doc.setIn(["b", 0], "z");
  doc.addIn(["b"], { k: null });
  doc.add(doc.createPair("d", [true]));
  const isRead =
    doc.get("a") === 5 &&
    doc.getIn(["b", 1, 0]) === 2 &&
    isScalar(doc.get("a", true)) &&
    doc.has("d") &&
    doc.hasIn(["d", 0]) &&
    !doc.hasIn(["d", 1]) &&
    doc.getIn(["a", "b"]) === undefined;
  const isDeleted =
    doc.delete("d") && !doc.has("d") && doc.deleteIn(["b", 0]) && !doc.deleteIn(["b", 9]);
  return (
    isRead &&
    isDeleted &&
    doc.toString() === "# top\na: 5 # one\n\nb:\n  - &y [ 2, 3 ]\n  - k: null\nc: *y\n" &&
    areEqual(doc.toJS(), { a: 5, b: [[2, 3], { k: null }], c: [2, 3] })
  );
};

const isCloneKept = () => {
  const doc = parseDocument(SOURCE);
  const copy = doc.clone();
  copy.setIn(["b", 1, 0], 9);
  return (
    areEqual(doc.toJSON(), { a: 1, b: ["x", [2, 3]], c: [2, 3] }) && copy.getIn(["b", 1, 0]) === 9
  );
};

const areNodesKept = () => {
  const doc = new Document({ list: ["a"], text: "b" });
  const list = doc.get("list");
  if (!isSeq(list)) return false;
  const alias = doc.createAlias(list, "l");
  doc.set("again", alias);
  const pair = doc.createPair("k", 1);
  return (
    isAlias(alias) &&
    alias instanceof Alias &&
    alias.resolve(doc) === list &&
    isMap(doc.contents) &&
    doc.contents instanceof YAMLMap &&
    list instanceof YAMLSeq &&
    isCollection(list) &&
    isDocument(doc) &&
    isPair(pair) &&
    pair instanceof Pair &&
    isNode(list) &&
    !isNode(pair) &&
    !isNode({}) &&
    isScalar(doc.createNode(1)) &&
    doc.createNode(1) instanceof Scalar &&
    doc.schema instanceof Schema &&
    doc.toString() === "list: &l\n  - a\ntext: b\nagain: *l\n"
  );
};

const getTypes = (doc: Document) => {
  const types: string[] = [];
  visit(doc, {
    Alias: (_key, node) => void types.push(`*${node.source}`),
    Map: (key) => void types.push(`map ${String(key)}`),
    Pair: (key) => void types.push(`pair ${String(key)}`),
    Scalar: (key, node) => void types.push(`${String(key)}=${String(node.value)}`),
    Seq: (_key, node) => void types.push(`seq ${node.items.length}`),
  });
  return types.join();
};

const VISITED =
  "map null,pair 0,key=a,value=1,pair 1,key=b,seq 2,0=x,seq 2,0=2,1=3,pair 2,key=c,*y";

const isVisitKept = () => {
  const doc = parseDocument(SOURCE);
  if (getTypes(doc) !== VISITED) return false;
  visit(doc, (key, node) => {
    if (isScalar(node) && node.value === "x") return visit.REMOVE;
    if (isScalar(node) && node.value === 2) return new Scalar("two");
    if (isPair(node) && isScalar(node.key) && node.key.value === "a") return visit.SKIP;
    if (key === "value" && isAlias(node)) return visit.BREAK;
    return undefined;
  });
  return areEqual(doc.toJS(), { a: 1, b: [["two", 3]], c: ["two", 3] });
};

const isAsyncVisitKept = async () => {
  const doc = parseDocument(SOURCE);
  const types: string[] = [];
  await visitAsync(doc, {
    Collection: async (_key, node) => {
      await Promise.resolve();
      types.push(`collection ${node.items.length}`);
    },
    Value: async (key, node) => {
      await Promise.resolve();
      if (isScalar(node) && node.value === "x") return visitAsync.REMOVE;
      if (isScalar(node) && node.value === 2) return new Scalar("two");
      types.push(`value ${String(key)}`);
      return undefined;
    },
    Pair: async (_key, node) =>
      isScalar(node.key) && node.key.value === "a" ? visitAsync.SKIP : undefined,
    Alias: async () => visitAsync.BREAK,
  });
  return types.join() + JSON.stringify(doc.toJS());
};

const isStreamKept = () => {
  const docs = parseAllDocuments("%YAML 1.1\n---\nyes\n--- !!set {a}\n...\n# end\n---\n- 010\n");
  const empty = parseAllDocuments("# only\n");
  const counter = new LineCounter();
  const composer = new Composer({ keepSourceTokens: true });
  const composed = [...composer.compose(new Parser(counter.addNewLine).parse("a: [1]\nb"))];
  return (
    Array.isArray(docs) &&
    docs.length === 3 &&
    "empty" in empty &&
    empty.comment === " only" &&
    composed.length === 1 &&
    composed[0].errors.length === 1 &&
    counter.lineStarts.join() === "0,7"
  );
};

const areErrorsKept = () => {
  const error = parseDocument("a: [").errors[0];
  const warning = parseDocument("!b c").warnings[0];
  const made = new YAMLParseError([0, 1], "BAD_INDENT", "bad");
  return (
    error instanceof YAMLParseError &&
    error instanceof YAMLError &&
    error.name === "YAMLParseError" &&
    warning instanceof YAMLWarning &&
    !(warning instanceof YAMLParseError) &&
    warning.code === "TAG_RESOLVE_FAILED" &&
    made.message === "bad" &&
    made.pos.join() === "0,1"
  );
};

const isOptionKept = () =>
  stringify({ b: 1, a: undefined, c: [undefined] }) === "b: 1\nc:\n  - null\n" &&
  stringify({ a: undefined }, { keepUndefined: true }) === "a: null\n" &&
  stringify(undefined) === undefined &&
  stringify({ b: 1, a: 2 }, { sortMapEntries: true }) === "a: 2\nb: 1\n" &&
  stringify({ b: 1, a: 2 }, ["a"]) === "a: 2\n" &&
  stringify({ b: 1 }, (_key, value) => (value === 1 ? "one" : value)) === "b: one\n" &&
  stringify({ a: { b: 1 } }, null, 4) === "a:\n    b: 1\n" &&
  stringify(new Map([[{ a: 1 }, new Set([1])]]), { version: "1.1" }) ===
    "!!omap\n- ? a: 1\n  : !!set\n    ? 1\n" &&
  stringify({ a: 1n, b: -0, c: Infinity, d: NaN }) === "a: 1\nb: -0\nc: .inf\nd: .nan\n" &&
  stringify([true, null], { trueStr: "yes", nullStr: "~" }) === "- yes\n- ~\n" &&
  stringify({ toJSON: () => "json" }) === "json\n";

const isTokenEdited = () => {
  const tokens = [...new Parser().parse("a: 1 # c\nb:\n- x\n- y\n")];
  const doc = tokens[0];
  if (doc.type !== "document") return false;
  CST.visit(doc, (item, path) => {
    if (item.value && CST.isScalar(item.value) && path.length === 1 && path[0][1] === 0)
      CST.setScalarValue(item.value, "2: 3");
    if (item.value && CST.isScalar(item.value) && item.value.source === "x")
      return CST.visit.REMOVE;
    return undefined;
  });
  const token = CST.createScalarToken("a\nb", { indent: 2, type: "BLOCK_LITERAL" });
  const scalar = CST.resolveAsScalar(token);
  return (
    CST.stringify(doc) === 'a: "2: 3" # c\nb:\n- y\n' &&
    scalar?.value === "a\nb" &&
    CST.isCollection(doc.value) &&
    CST.visit.itemAtPath(doc, [["value", 1]])?.value?.type === "block-seq" &&
    CST.visit.parentCollection(doc, [["value", 1]]) === doc.value
  );
};
type Part = 0 | 1 | 2 | 3;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 0 };

const PARTS: Readonly<Record<Part, () => boolean>> = {
  0: () => isEditKept() && isCloneKept(),
  1: () => areNodesKept() && isVisitKept(),
  2: () => isStreamKept() && areErrorsKept(),
  3: () => isOptionKept() && isTokenEdited(),
};

let part: Part = 0;
let isPartRight = true;
let isAsyncRight = true;

export const readPart = async () => {
  isPartRight = PARTS[part]();
  isAsyncRight =
    (await isAsyncVisitKept()) ===
    'collection 3,value key,collection 2,collection 2,value 0,value 1,value key{"a":1,"b":[["two",3]],"c":["two",3]}';
  part = NEXT[part];
};

export const isPartKept = () => isPartRight;

export const isAsyncKept = () => isAsyncRight;
