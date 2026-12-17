// entry-joi-declared-proto-key.mjs
// Loads ./module.js when it sits next to this file, else the package in MODULE_ROOT.
// Prints {"leaked":bool,"fixed":bool,"controls":bool}.
import { createRequire } from "node:module";
import { join } from "node:path";

const root = process.env.MODULE_ROOT;
const localRequire = root
  ? createRequire(join(root, "package.json"))
  : createRequire(import.meta.url);
const loaded = root ? localRequire("joi") : await import("./module.js");
const Joi = loaded.default ?? loaded;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const scalar = Joi.object({ ["__proto__"]: Joi.number() });
const nested = Joi.object({ ["__proto__"]: Joi.object({ x: Joi.number() }) });

const valid = scalar.validate({ ["__proto__"]: 5 });
const invalid = nested.validate(JSON.parse('{"__proto__":{"x":"bad"}}'));

const rejectedValid = valid.error !== undefined;
const acceptedInvalid = invalid.error === undefined;

const plain = Joi.object({ a: Joi.number() });
const controls =
  plain.validate({ a: 1 }).error === undefined &&
  plain.validate({ a: "x" }).error.details[0].type === "number.base" &&
  plain.validate({ a: 1, constructor: 5 }).error.details[0].type === "object.unknown" &&
  plain.validate({ a: 1, ["__proto__"]: "ignored" }).error === undefined &&
  plain.unknown().validate({ a: 1, ["__proto__"]: "kept" }).error === undefined &&
  scalar.validate({}).error.details[0].type === "number.base" &&
  Joi.object({ o: Joi.object({ x: Joi.number() }) }).validate({ o: { x: "bad" } }).error.details[0]
    .type === "number.base";

const fixed =
  !rejectedValid &&
  hasOwn(valid.value, "__proto__") &&
  valid.value["__proto__"] === 5 &&
  !acceptedInvalid &&
  invalid.error.details[0].type === "number.base";

console.log(JSON.stringify({ leaked: rejectedValid || acceptedInvalid, fixed, controls }));
