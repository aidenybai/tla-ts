import { isCompiledBinary } from "./compiled-binary";
import { isModelCompiled } from "./compiled-units";
import { isUnitCompiled, type GeneratedUnit } from "./generated-code";
import type { ArrayShape } from "./rule-program";
import { UnsupportedRule } from "./rule-syntax";

const OVERRIDE = globalThis.process?.env?.TLA_TS_RULES;

/** Whether the rule engine replaces a unit, because an executable can't compile it. */
export const areRulesUsed = (unit: GeneratedUnit) =>
  OVERRIDE === undefined ? isCompiledBinary() && !isUnitCompiled(unit) : OVERRIDE === "1";

/** Whether every unit runs in the rule engine, so that a plan can replace one before it is written. */
export const areAllUnitsRules = () =>
  OVERRIDE === undefined ? isCompiledBinary() && !isModelCompiled : OVERRIDE === "1";

/** Whether a search can need the rule engine, which Node.js would load for nothing. */
export const isRuleEngineLoaded = () =>
  OVERRIDE === undefined ? isCompiledBinary() : OVERRIDE === "1";

export const FINGERPRINT_BODY = " return (s/*: Plain[]*/) => {";

export const attempt = <Result>(create: () => Result): Result | undefined => {
  try {
    return create();
  } catch (error) {
    if (error instanceof UnsupportedRule) { console.error('UNSUPPORTED', error.message.slice(0, 200), (error.stack ?? '').split('\n').slice(1, 6).join(' ').replace(/\S*src./g, '')); return undefined; }
    throw error;
  }
};

export const KeyKind = {
  Plain: 0,
  Atom: 1,
  Option: 2,
  Mixed: 3,
  List: 4,
  Set: 5,
  Map: 6,
  Fixed: 7,
  Tagged: 8,
} as const;

export const SignatureKind = {
  Atom: 0,
  Option: 1,
  Mixed: 2,
  List: 3,
  Record: 4,
  Function: 5,
  Map: 6,
} as const;

export const ImageKind = {
  Same: 0,
  Atom: 1,
  Option: 2,
  Mixed: 3,
  List: 4,
  Set: 5,
  AtomSet: 6,
  Function: 7,
  Fields: 8,
  Tuple: 9,
  Tagged: 10,
  Values: 11,
  Map: 12,
} as const;

export const INTEGER_ESCAPE = 254;
export const ATOM_ESCAPE = 255;

export const PlanKind = {
  Scalar: 0,
  Boolean: 1,
  Option: 2,
  Packed: 3,
  Mixed: 4,
  List: 5,
  Fixed: 6,
  Tagged: 7,
  Tuple: 8,
} as const;

export const HashKind = {
  Word: 0,
  Fields: 1,
  Integers: 2,
  Booleans: 3,
  Matrix: 4,
  Bytes: 5,
} as const;

export const HashPlanKind = {
  Entry: 0,
  Integer: 1,
  Option: 2,
  Mixed: 3,
  Integers: 4,
  Atoms: 5,
  Records: 6,
  Sequence: 7,
  Set: 8,
  MaskedMap: 9,
  Map: 10,
  Fields: 11,
  Tagged: 12,
  Tuple: 13,
  Function: 14,
  Joined: 15,
  Packed: 16,
  Constant: 17,
  JoinedBits: 18,
  WideRecords: 19,
} as const;

export const MIXED: ArrayShape = { kind: "array", item: undefined, fields: [], isMixed: true };

/** The level of the state that is explored, which changes between runs of a rule. */
export class RuleLevel {
  readonly level: { value: number };

  constructor(level: { value: number }) {
    this.level = level;
  }
}
