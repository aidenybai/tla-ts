import { Ajv } from "ajv";
import { Ajv2019 } from "ajv/dist/2019.js";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Ajv as JsonTypeAjv } from "ajv/dist/jtd.js";
import writeStandalone from "ajv/dist/standalone/index.js";

type Count = 0 | 1 | 2 | 3 | 4;

const UNCHECKED = { meta: false, validateSchema: false };
const isPair = new Ajv2020(UNCHECKED).compile({
  type: "array",
  prefixItems: [{ type: "integer" }, { type: "string" }],
  items: false,
  minItems: 2,
});
const isClosed = new Ajv2019(UNCHECKED).compile({
  type: "object",
  properties: { count: { type: "integer" } },
  unevaluatedProperties: false,
});
const typed = new JsonTypeAjv(UNCHECKED);
const isTyped = typed.compile({ properties: { count: { type: "uint8" } } });
const writeTyped = typed.compileSerializer({ properties: { count: { type: "uint8" } } });
const readTyped = typed.compileParser<{ count: number }>({
  properties: { count: { type: "uint8" } },
});

const source = new Ajv({ ...UNCHECKED, code: { source: true } });
const code = writeStandalone(source, source.compile({ type: "boolean" }));

let isEveryDraftRight = true;

export const readDrafts = (next: Count) => {
  const text = writeTyped({ count: next });
  isEveryDraftRight =
    isPair([next, "a"]) &&
    !isPair([next, "a", 1]) &&
    isClosed({ count: next }) &&
    !isClosed({ count: next, extra: 1 }) &&
    isTyped({ count: next }) &&
    !isTyped({ count: -1 }) &&
    text === `{"count":${next}}` &&
    readTyped(text)?.count === next &&
    readTyped("{") === undefined;
  isPair([0, "a"]);
  isClosed({});
  isTyped({ count: 0 });
  readTyped(text);
};

export const isEveryDraftChecked = () => isEveryDraftRight;

export const isCodeStandalone = () => code.includes('typeof data !== "boolean"');
