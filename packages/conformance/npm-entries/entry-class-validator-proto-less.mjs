// entry-class-validator-proto-less.mjs
// Loads ./module.js when it sits next to this file, else the package in MODULE_ROOT.
// Prints {"leaked":bool,"fixed":bool,"controls":bool}.
import { createRequire } from "node:module";
import { join } from "node:path";
import { parse } from "node:querystring";

const root = process.env.MODULE_ROOT;
const localRequire = root
  ? createRequire(join(root, "package.json"))
  : createRequire(import.meta.url);
localRequire("reflect-metadata");
const loaded = root ? localRequire("class-validator") : await import("./module.js");
const validator = loaded.default ?? loaded;
const { validateSync, IsString } = validator;

class Dto {
  constructor(name) {
    this.name = name;
  }
}
IsString()(Dto.prototype, "name");

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const params = parse("name=ok");
let threwDefault = false;
let defaultErrors = [];
try {
  defaultErrors = validateSync(params);
} catch (error) {
  threwDefault = true;
}

let threwLoose = false;
let looseErrors = [];
try {
  looseErrors = validateSync(params, { forbidUnknownValues: false });
} catch (error) {
  threwLoose = true;
}

const controlInstance = new Dto("ok");
const controlBad = new Dto(1);
const protoInstance = Object.assign(Object.create(Dto.prototype), { name: 1 });
const plainObjectErrors = validateSync({ name: "ok" });

const controls =
  hasOwn(params, "name") &&
  Object.getPrototypeOf(params) === null &&
  validateSync(controlInstance).length === 0 &&
  validateSync(controlBad).some(
    (error) => error.property === "name" && error.constraints && error.constraints.isString,
  ) &&
  validateSync(protoInstance).some(
    (error) => error.property === "name" && error.constraints && error.constraints.isString,
  ) &&
  plainObjectErrors.length === 1 &&
  plainObjectErrors[0].constraints !== undefined &&
  plainObjectErrors[0].constraints.unknownValue !== undefined;

const reportsUnknownValue =
  defaultErrors.length === 1 &&
  defaultErrors[0].constraints !== undefined &&
  defaultErrors[0].constraints.unknownValue !== undefined;
const fixed = !threwDefault && !threwLoose && reportsUnknownValue && looseErrors.length === 0;

console.log(JSON.stringify({ leaked: threwDefault || threwLoose, fixed, controls }));
