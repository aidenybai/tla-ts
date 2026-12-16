// entry-joi-proto-key.mjs
// Runs against the tree named by MODULE_ROOT (default: /tmp/scout-schema/unpatched).
// Prints {"leaked":bool,"fixed":bool,"controls":bool}.
import { createRequire } from "node:module";
import { join } from "node:path";

const root = process.env.MODULE_ROOT || "/tmp/scout-schema/unpatched";
const require = createRequire(join(root, "package.json"));
const Joi = require("joi");

const strict = Joi.object({ a: Joi.number() });
const permissive = Joi.object({ a: Joi.number() }).unknown();

const payload = JSON.parse('{"a":1,"__proto__":5}');
const result = strict.validate(payload);

const accepted = result.error === undefined;
const dropped = !Object.prototype.hasOwnProperty.call(result.value, "__proto__");
const reportedUnknown =
  result.error !== undefined &&
  result.error.details.length === 1 &&
  result.error.details[0].type === "object.unknown" &&
  result.error.details[0].path.length === 1 &&
  result.error.details[0].path[0] === "__proto__";
const kept = Object.prototype.hasOwnProperty.call(permissive.validate(payload).value, "__proto__");

const isRejected = (json, type) => {
  const verdict = strict.validate(JSON.parse(json));
  return verdict.error !== undefined && verdict.error.details[0].type === type;
};

const controls =
  strict.validate(JSON.parse('{"a":1}')).error === undefined &&
  isRejected('{"a":"x"}', "number.base") &&
  isRejected('{"a":1,"b":2}', "object.unknown") &&
  isRejected('{"a":1,"constructor":5}', "object.unknown") &&
  Object.keys(payload).length === 2;

console.log(
  JSON.stringify({ leaked: accepted && dropped, fixed: reportedUnknown && kept, controls }),
);
