import { createClosures, createRunClosure, hasClosures } from "./code-closures";
import { compiledUnits, type GeneratedFactory } from "./compiled-units";
import { UnsupportedRule } from "./rule-syntax";
import { isCompiledBinary } from "./compiled-binary";

/** JavaScript whose types are in comments, as in `(state/*: Plain[]*\/) => ...`, for the native build. */
export interface GeneratedUnit {
  parameters: string;
  source: string;
}

const CLOSURES = globalThis.process?.env?.TLA_TS_CLOSURES;
export const areClosuresUsed = CLOSURES === undefined ? isCompiledBinary() : CLOSURES === "1";
const RECORDING = globalThis.process?.env?.TLA_TS_RECORD_UNITS;

// Bun's JavaScriptCore makes a tail call of strict code without a frame, so an endless recursion wouldn't overflow the stack.
export const getReturn = (code: string) => `{ const result = ${code}; return result; }`;

export const getUnitKey = (unit: GeneratedUnit) => `${unit.parameters}\n${unit.source}`;

const recordUnit = (unit: GeneratedUnit, path: string) => {
  const fileSystem: typeof import("node:fs") = globalThis.process.getBuiltinModule("node:fs");
  fileSystem.appendFileSync(path, `${JSON.stringify(unit)}\n`);
};

const interpretUnit = (unit: GeneratedUnit): GeneratedFactory => {
  // eslint-disable-next-line no-new-func
  return new Function(unit.parameters, unit.source);
};

const attemptClosures = <Result>(create: () => Result, getOther: () => Result): Result => {
  try {
    return create();
  } catch (error) {
    if (error instanceof UnsupportedRule) return getOther();
    throw error;
  }
};

const evaluateUnit = (unit: GeneratedUnit): GeneratedFactory => {
  if (RECORDING !== undefined) recordUnit(unit, RECORDING);
  if (!areClosuresUsed || !hasClosures(unit)) return interpretUnit(unit);
  return attemptClosures(
    () => {
      const link = createClosures(unit);
      return (...inputs: unknown[]) =>
        attemptClosures(
          () => link(...inputs),
          () => interpretUnit(unit)(...inputs),
        );
    },
    () => interpretUnit(unit),
  );
};

export const isUnitCompiled = (unit: GeneratedUnit) => compiledUnits.has(getUnitKey(unit));

export const createGenerated = <Inputs extends unknown[], Result>(
  unit: GeneratedUnit,
): ((...inputs: Inputs) => Result) => {
  const factory = compiledUnits.get(getUnitKey(unit)) ?? evaluateUnit(unit);
  return (...inputs) => factory(...inputs);
};

/** Makes a function out of a unit whose first parameter is always `helpers`. */
export const createGeneratedRun = (unit: GeneratedUnit, helpers: unknown): GeneratedFactory => {
  const compiled = compiledUnits.get(getUnitKey(unit));
  if (compiled !== undefined) return compiled;
  if (RECORDING !== undefined) recordUnit(unit, RECORDING);
  return areClosuresUsed
    ? attemptClosures(
        () => createRunClosure(unit, helpers),
        () => interpretUnit(unit),
      )
    : interpretUnit(unit);
};
