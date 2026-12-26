import { compiledUnits, type GeneratedFactory } from "./compiled-units";

/** JavaScript whose types are in comments, as in `(state/*: Plain[]*\/) => ...`, for the native build. */
export interface GeneratedUnit {
  parameters: string;
  source: string;
}

const RECORDING = globalThis.process?.env?.TLA_TS_RECORD_UNITS;

export const getUnitKey = ({ parameters, source }: GeneratedUnit) => `${parameters}\n${source}`;

const recordUnit = (unit: GeneratedUnit, path: string) => {
  const fileSystem: typeof import("node:fs") = globalThis.process.getBuiltinModule("node:fs");
  fileSystem.appendFileSync(path, `${JSON.stringify(unit)}\n`);
};

export const createGenerated = (unit: GeneratedUnit): GeneratedFactory => {
  const compiled = compiledUnits.get(getUnitKey(unit));
  if (compiled !== undefined) return compiled;
  if (RECORDING !== undefined) recordUnit(unit, RECORDING);
  // eslint-disable-next-line no-new-func
  return new Function(unit.parameters, unit.source) as GeneratedFactory;
};
