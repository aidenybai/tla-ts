import DefaultAjv, {
  _,
  Ajv,
  CodeGen,
  type KeywordCxt,
  KeywordCxt as KeywordContext,
  MissingRefError,
  Name,
  nil,
  str,
  stringify,
  ValidationError,
} from "ajv";

type Count = 0 | 1 | 2 | 3 | 4;

const BASKET = {
  $id: "basket",
  type: "object",
  properties: { count: { $ref: "count" }, limit: { type: "integer" } },
  required: ["count"],
  additionalProperties: false,
};

const UNCHECKED = { meta: false, validateSchema: false };
const ajv = new Ajv({ ...UNCHECKED, allErrors: true, $data: true });
ajv.addFormat("code", /^[a-z]\d$/);
ajv.addKeyword({
  keyword: "isEven",
  type: "number",
  schemaType: "boolean",
  error: {
    message: (context) => str`must be ${context.schema ? "even" : "odd"}`,
    params: (context) => _`{wanted: ${context.schema}}`,
  },
  code: (context: KeywordCxt) => {
    context.fail(_`(${context.data} % 2 === 0) !== ${context.schema}`);
  },
});
ajv.addVocabulary(["note"]);
ajv.addSchema({ $id: "count", type: "integer", minimum: 0, maximum: 3, note: "in stock" });

const isBasket = ajv.compile<{ count: number }>(BASKET);
const isLine = ajv.compile({
  type: "object",
  properties: {
    even: { type: "integer", isEven: true },
    code: { type: "string", format: "code" },
    count: { type: "integer", maximum: { $data: "1/limit" } },
    limit: {},
  },
});
const checkSetup = () => {
  const other = new DefaultAjv();
  other.addMetaSchema({ $id: "meta", type: "object" });
  other.addSchema({ type: "boolean" }, "flag");
  const isKnown = other.getSchema("flag")?.(true) === true;
  other.removeSchema("flag");
  other.addKeyword({ keyword: "note", validate: () => true });
  const isNoted = other.getKeyword("note") !== false;
  other.removeKeyword("note");
  let missing = "";
  try {
    other.compile({ $ref: "nowhere" });
  } catch (error) {
    if (error instanceof MissingRefError) missing = error.missingRef;
  }
  const generator = new CodeGen(other.scope);
  const total = generator.const("total", _`1 + 2`);
  generator.if(_`${total} > 2`, () => generator.code(_`report(${total})`));
  return (
    DefaultAjv === Ajv &&
    ajv.validate("count", 0) === true &&
    isKnown &&
    other.getSchema("flag") === undefined &&
    isNoted &&
    other.getKeyword("note") === false &&
    missing === "nowhere" &&
    other.validateSchema({ type: "string" }) === true &&
    other.validateSchema({ type: "text" }) === false &&
    total instanceof Name &&
    generator.toString() === "const total0 = 1 + 2;if(total0 > 2){report(total0);}" &&
    nil.toString() === "" &&
    stringify("a\u2028").toString() === '"a\\u2028"' &&
    new ValidationError([{ message: "wrong" }]).message === "validation failed" &&
    typeof KeywordContext === "function" &&
    ajv.$dataMetaSchema({ properties: {} }, []).properties !== undefined
  );
};

let count: Count = 0;
let isEveryBasketRight = true;
const isSetUp = checkSetup();

export const fill = (next: Count) => {
  const isFull = !isBasket({ count: next });
  isEveryBasketRight =
    isFull === next > 3 &&
    ajv.errorsText(isBasket.errors) === (isFull ? "data/count must be <= 3" : "No errors") &&
    isLine({ even: next }) === (next % 2 === 0) &&
    ajv.errorsText(isLine.errors) === (next % 2 === 0 ? "No errors" : "data/even must be even") &&
    isLine({ count: next, limit: 2 }) === next <= 2 &&
    isLine({ code: `a${next}` }) &&
    !isLine({ code: `${next}` }) &&
    !isBasket({ count: next, extra: 1 }) &&
    ajv.validate("count", 0) === true;
  if (!isFull) count = next;
  isBasket({ count: 0 });
  isLine({});
};

export const isStockKept = () => count <= 3;

export const isEveryBasketChecked = () => isEveryBasketRight;

export const isEveryExportRight = () => isSetUp;
