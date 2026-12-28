// entry-class-validator-whitelist-arity.mjs
// Loads ./module.js when it sits next to this file, else the package in MODULE_ROOT.
// Prints {"leaked":bool,"fixed":bool,"controls":bool}.
import { createRequire } from "node:module";
import { join } from "node:path";

const root = process.env.MODULE_ROOT;
const localRequire = root
  ? createRequire(join(root, "package.json"))
  : createRequire(import.meta.url);
localRequire("reflect-metadata");
const loaded = root ? localRequire("class-validator") : await import("./module.js");
const validator = loaded.default ?? loaded;
const { validateSync, IsString } = validator;

class Dto {
  constructor(extra) {
    this.name = "ok";
    this[extra] = "extra";
  }
}
IsString()(Dto.prototype, "name");

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const stripTarget = new Dto("hasOwnProperty");
validateSync(stripTarget, { whitelist: true });
const isStripped = !hasOwn(stripTarget, "hasOwnProperty");

const forbidTarget = new Dto("hasOwnProperty");
const forbidErrors = validateSync(forbidTarget, { whitelist: true, forbidNonWhitelisted: true });
const isRejected = forbidErrors.some(
  (error) =>
    error.property === "hasOwnProperty" &&
    error.constraints &&
    error.constraints.whitelistValidation,
);

const plainStrip = new Dto("zzz");
validateSync(plainStrip, { whitelist: true });
const plainForbid = new Dto("zzz");
const plainErrors = validateSync(plainForbid, { whitelist: true, forbidNonWhitelisted: true });

const arityZeroStrip = new Dto("toString");
validateSync(arityZeroStrip, { whitelist: true });
const arityZeroErrors = validateSync(new Dto("toString"), {
  whitelist: true,
  forbidNonWhitelisted: true,
});

const badField = new Dto("hasOwnProperty");
badField.name = 1;

const controls =
  !hasOwn(plainStrip, "zzz") &&
  plainErrors.some((error) => error.property === "zzz") &&
  !hasOwn(arityZeroStrip, "toString") &&
  arityZeroErrors.some((error) => error.property === "toString") &&
  validateSync(new Dto("hasOwnProperty")).length === 0 &&
  validateSync(badField).some(
    (error) => error.property === "name" && error.constraints && error.constraints.isString,
  );

console.log(
  JSON.stringify({ leaked: !isStripped && !isRejected, fixed: isStripped && isRejected, controls }),
);
