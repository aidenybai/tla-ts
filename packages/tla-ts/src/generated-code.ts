import { compiledUnits, type GeneratedFactory } from "./compiled-units";

/** JavaScript whose types are in comments, as in `(state/*: Plain[]*\/) => ...`, for the native build. */
export interface GeneratedUnit {
  parameters: string;
  source: string;
}

const RECORDING = globalThis.process?.env?.TLA_TS_RECORD_UNITS;

export const getUnitKey = (unit: GeneratedUnit) => `${unit.parameters}\n${unit.source}`;

const recordUnit = (unit: GeneratedUnit, path: string) => {
  const fileSystem: typeof import("node:fs") = globalThis.process.getBuiltinModule("node:fs");
  fileSystem.appendFileSync(path, `${JSON.stringify(unit)}\n`);
};

const evaluateUnit = (unit: GeneratedUnit): GeneratedFactory => {
  if (RECORDING !== undefined) recordUnit(unit, RECORDING);
  // eslint-disable-next-line no-new-func
  return new Function(unit.parameters, unit.source);
};

export const hasCompiledUnits = () => compiledUnits.size > 0;

export const isUnitCompiled = (unit: GeneratedUnit) => compiledUnits.has(getUnitKey(unit));

export const createGenerated = <Inputs extends unknown[], Result>(
  unit: GeneratedUnit,
): ((...inputs: Inputs) => Result) => {
  const factory = compiledUnits.get(getUnitKey(unit)) ?? evaluateUnit(unit);
  return (...inputs) => factory(...inputs);
};
