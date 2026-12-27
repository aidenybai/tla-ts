import { CST, Parser, parse, type Scalar } from "yaml";

const SOURCES: readonly string[] = [
  "a: b\n",
  "a: 'b' # c\n",
  "a: |\n  b\n",
  "a: >- # c\n  b\n",
  "- a\n- b\n",
  "[a, b]\n",
  "a:\n  b: c\nd: e\n",
  "- |\n b\n- c\n",
];

const TEXTS: readonly string[] = ["x y", "x\ny", "x\ny\n", "\nx", "x: y", "#x", "'x\"", "x\n\n"];

const TYPES: readonly (Scalar.Type | undefined)[] = [
  undefined,
  "PLAIN",
  "QUOTE_DOUBLE",
  "QUOTE_SINGLE",
  "BLOCK_LITERAL",
  "BLOCK_FOLDED",
];

const isEditKept = (source: string, text: string, type: Scalar.Type | undefined) => {
  const doc = [...new Parser().parse(source)][0];
  if (doc.type !== "document") return false;
  const items: CST.CollectionItem[] = [];
  CST.visit(doc, (item) => {
    if (CST.isScalar(item.value)) items.push(item);
  });
  const last = items.at(-1);
  if (!last?.value) return false;
  CST.setScalarValue(last.value, text, {
    afterKey: last.sep !== undefined,
    inFlow: source.startsWith("["),
    type,
  });
  return (
    CST.resolveAsScalar(last.value)?.value === text &&
    JSON.stringify(parse(CST.stringify(doc))).includes(JSON.stringify(text))
  );
};

const isTokenKept = (text: string, type: Scalar.Type | undefined) =>
  [{ indent: 2 }, { indent: 2, implicitKey: true }, { indent: 2, inFlow: true, offset: 4 }].every(
    (context) =>
      CST.resolveAsScalar(CST.createScalarToken(text, { ...context, type }))?.value === text,
  );

type Part = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 0 };

let part: Part = 0;
let isEditRight = true;

export const editScalar = () => {
  const text = TEXTS[part];
  isEditRight = TYPES.every(
    (type) => isTokenKept(text, type) && SOURCES.every((source) => isEditKept(source, text, type)),
  );
  part = NEXT[part];
};

export const isEditedTextKept = () => isEditRight;
