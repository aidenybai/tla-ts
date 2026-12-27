import { Ajv, MissingRefError, ValidationError, type AnySchemaObject } from "ajv";

type UserId = 1 | 2 | 3;

const SCHEMAS = new Map<string, AnySchemaObject>([
  ["user.json", { type: "object", required: ["id"], properties: { id: { $ref: "id.json" } } }],
  ["id.json", { type: "integer", maximum: 2 }],
]);

const loads: string[] = [];

const UNCHECKED = { meta: false, validateSchema: false };
const ajv = new Ajv({
  ...UNCHECKED,
  loadSchema: async (uri) => {
    loads.push(uri);
    const schema = SCHEMAS.get(uri);
    if (schema === undefined) throw new Error(`no ${uri}`);
    return schema;
  },
});

ajv.addKeyword({
  keyword: "isKnown",
  async: true,
  type: "number",
  validate: async (_schema: unknown, id: number) => id < 3,
});

const failures: string[] = [];

const note = (error: unknown) => {
  failures.push(error instanceof Error ? error.message : "other");
};

const validators = {
  isUser: (_value: unknown): unknown => undefined,
  isPair: (_value: unknown): unknown => undefined,
  readKnown: (_value: unknown): unknown => undefined,
};

void ajv
  .compileAsync({ $ref: "user.json" })
  .then((validate) => (validators.isUser = validate))
  .then(() => ajv.compileAsync({ type: "array", items: { $ref: "user.json" }, maxItems: 2 }))
  .then((validate) => (validators.isPair = validate));
void ajv
  .compileAsync({
    $async: true,
    type: "object",
    properties: { id: { type: "integer", isKnown: true } },
  })
  .then((validate) => (validators.readKnown = validate));
void ajv.compileAsync({ $ref: "none.json" }).catch(note);

const getThrown = (run: () => unknown) => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

const missed = getThrown(() => ajv.compile({ $ref: "other.json" }));
const unset = getThrown(() => new Ajv(UNCHECKED).compileAsync({ type: "string" }));

let last: UserId | "none" = "none";
let isAccepted = false;
let isAnswerRight = true;

const readKnown = async (id: UserId) => {
  try {
    const value = await validators.readKnown({ id });
    return typeof value === "object" && value !== null && "id" in value && value.id === id;
  } catch (error) {
    return error instanceof ValidationError && error.errors[0].keyword === "isKnown" && "refused";
  }
};

const clearErrors = async () => {
  validators.isUser({ id: 1 });
  validators.isPair([{ id: 1 }]);
  await validators.readKnown({ id: 1 });
};

export const check = async (id: UserId) => {
  const isUser = validators.isUser({ id }) === true;
  const isPair = validators.isPair([{ id: 1 }, { id }]) === true;
  const known = await readKnown(id);
  isAnswerRight = isPair === isUser && known === (isUser ? true : "refused");
  isAccepted = isUser;
  last = id;
  await clearErrors();
};

export const isAnswerKept = () => isAnswerRight;

export const isLimitKept = () => isAccepted === (last !== "none" && last <= 2);

export const isEachSchemaLoadedOnce = () =>
  loads.toSorted().join() === "id.json,none.json,user.json";

export const isEachFailureNoted = () =>
  missed instanceof MissingRefError &&
  missed.missingSchema === "other.json" &&
  unset instanceof Error &&
  unset.message === "options.loadSchema should be a function" &&
  failures.join() === "no none.json";
