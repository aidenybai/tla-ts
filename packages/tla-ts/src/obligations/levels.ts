import { TlaProofError, TlapmBugError } from "../errors";
import {
  adjoin,
  adjoinAll,
  getBoundedFresh,
  getBoundFresh,
  getFresh,
  getLocalDefn,
  getParamFresh,
  getScopeAt,
  isBuiltinApply,
  type Builtin,
  type Defn,
  type Expr,
  type Hyp,
  type Level,
  type LevelInfo,
  type Scope,
} from "./expression";

const EMPTY_PARAMS = new Set<string>();
const EMPTY_WEIGHTS: boolean[] = [];

const makeStaticInfo = (level: number, arity: number): LevelInfo => ({
  level,
  weights: arity === 0 ? EMPTY_WEIGHTS : Array.from({ length: arity }, () => true),
  params: EMPTY_PARAMS,
});

const STATIC_INFOS: readonly (readonly LevelInfo[])[] = [
  [makeStaticInfo(0, 0), makeStaticInfo(0, 1), makeStaticInfo(0, 2), makeStaticInfo(0, 3)],
  [makeStaticInfo(1, 0), makeStaticInfo(1, 1), makeStaticInfo(1, 2), makeStaticInfo(1, 3)],
  [makeStaticInfo(2, 0), makeStaticInfo(2, 1), makeStaticInfo(2, 2), makeStaticInfo(2, 3)],
  [makeStaticInfo(3, 0), makeStaticInfo(3, 1), makeStaticInfo(3, 2), makeStaticInfo(3, 3)],
];

const getInfo = (level: number, arity = 0): LevelInfo => {
  if (level >= 0 && level <= 3 && arity >= 0 && arity <= 3) {
    return STATIC_INFOS[level][arity];
  }
  return {
    level,
    weights: arity === 0 ? EMPTY_WEIGHTS : Array.from({ length: arity }, () => true),
    params: EMPTY_PARAMS,
  };
};

const BUILTIN_LEVELS: Partial<Record<Builtin, [number, number]>> = {
  TRUE: [0, 0],
  FALSE: [0, 0],
  Implies: [0, 2],
  Equiv: [0, 2],
  Conj: [0, 2],
  Disj: [0, 2],
  Neg: [0, 1],
  Eq: [0, 2],
  Neq: [0, 2],
  STRING: [0, 0],
  BOOLEAN: [0, 0],
  SUBSET: [0, 1],
  UNION: [0, 1],
  DOMAIN: [0, 1],
  Subseteq: [0, 2],
  Mem: [0, 2],
  Notmem: [0, 2],
  Setminus: [0, 2],
  Cap: [0, 2],
  Cup: [0, 2],
  Actplus: [3, 2],
  BoxTrue: [3, 1],
  BoxFalse: [3, 1],
  Diamond: [3, 1],
  Prime: [2, 1],
  StrongPrime: [2, 1],
  ENABLED: [1, 1],
  UNCHANGED: [2, 1],
  Leadsto: [3, 2],
  Cdot: [2, 2],
  Nat: [0, 0],
  Int: [0, 0],
  Real: [0, 0],
  Infinity: [0, 0],
  Plus: [0, 2],
  Minus: [0, 2],
  Times: [0, 2],
  Ratio: [0, 2],
  Quotient: [0, 2],
  Remainder: [0, 2],
  Exp: [0, 2],
  Divides: [0, 2],
  Lteq: [0, 2],
  Lt: [0, 2],
  Gteq: [0, 2],
  Gt: [0, 2],
  Range: [0, 2],
  Uminus: [0, 1],
  Seq: [0, 1],
  Len: [0, 1],
  BSeq: [0, 2],
  Cat: [0, 2],
  Append: [0, 2],
  Head: [0, 1],
  Tail: [0, 1],
  SubSeq: [0, 3],
  SelectSeq: [0, 2],
  OneArg: [0, 2],
  Extend: [0, 2],
  Print: [0, 2],
  PrintT: [0, 1],
  Assert: [0, 2],
  JavaTime: [0, 0],
  TLCGet: [0, 1],
  TLCSet: [0, 2],
  Permutations: [0, 1],
  SortSeq: [0, 2],
  RandomElement: [0, 1],
  Any: [0, 0],
  ToString: [0, 1],
  Unprimable: [0, 1],
};

export const LEVEL_NUMBERS: Record<Level, number> = {
  Constant: 0,
  State: 1,
  Action: 2,
  Temporal: 3,
  Unknown: 0,
};

const getHypLevel = (scope: Scope): LevelInfo => {
  if (scope.hypLevel !== undefined) return scope.hypLevel;
  const hyp = scope.hyp;
  let info: LevelInfo;
  switch (hyp.kind) {
    case "Flex":
      info = getInfo(1);
      break;
    case "Fresh":
      info = getInfo(LEVEL_NUMBERS[hyp.level], hyp.shape);
      break;
    case "Defn": {
      const definition = hyp.definition;
      if (definition.kind === "Recursive") {
        info = getInfo(LEVEL_NUMBERS.Constant, definition.shape);
        break;
      }
      if (definition.kind !== "Operator" && definition.kind !== "Bpragma") {
        throw new TlapmBugError();
      }
      info = getLevelInfo(scope.rest, definition.body);
      break;
    }
    case "Fact":
      info = getInfo(getLevelOnly(scope.rest, hyp.expression, undefined));
      break;
  }
  scope.hypLevel = info;
  return info;
};

export const LEVEL_STATIC_ZERO = STATIC_INFOS[0][0];

export const LEVEL_FLAG_SUB = 1;
export const LEVEL_FLAG_UNCHANGED = 2;
export const LEVEL_FLAG_COMMUTE = 4;
export const LEVEL_FLAG_BINDER = 8;
export const LEVEL_FLAG_COALESCE = 16;
export const LEVEL_FLAG_LET_OR_SEQ = 32;
export const LEVEL_FLAG_EXCEPT = 64;
export const LEVEL_FLAG_LET = 128;

export let levelScanFlags = 0;

export const resetLevelScanFlags = () => {
  levelScanFlags = 0;
};

const ANON_FRESH_BY_LEVEL: readonly Hyp[] = [
  getFresh("", "Constant"),
  getFresh("", "State"),
  getFresh("", "Action"),
  getFresh("", "Temporal"),
];

const localLevelStack: number[] = [];

const flushLocalLevels = (scope: Scope | undefined, baseDepth: number): Scope | undefined => {
  let current = scope;
  for (let i = baseDepth; i < localLevelStack.length; i++) {
    current = adjoin(current, ANON_FRESH_BY_LEVEL[localLevelStack[i]]);
  }
  return current;
};

const getLevelOnly = (
  scope: Scope | undefined,
  expression: Expr,
  paramsOut: Set<string> | undefined,
  localBase = localLevelStack.length,
): number => {
  switch (expression.kind) {
    case "Ix": {
      const localCount = localLevelStack.length - localBase;
      if (expression.index <= localCount) {
        return localLevelStack[localLevelStack.length - expression.index];
      }
      const hypScope = getScopeAt(scope, expression.index - 1 - localCount);
      if (!hypScope) throw new TlapmBugError();
      if (paramsOut !== undefined && hypScope.hyp.kind === "Fresh") {
        paramsOut.add(hypScope.hyp.name);
      }
      const info = getHypLevel(hypScope);
      if (paramsOut !== undefined && info.params.size > 0) {
        for (const name of info.params) paramsOut.add(name);
      }
      return info.level;
    }
    case "Internal": {
      const entry = BUILTIN_LEVELS[expression.builtin];
      if (!entry) throw new TlapmBugError();
      return entry[0];
    }
    case "Opaque":
    case "String":
    case "Num":
      return 0;
    case "Lambda": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      const fullScope =
        localLevelStack.length > localBase ? flushLocalLevels(scope, localBase) : scope;
      const info = getLevelInfo(fullScope, expression);
      if (paramsOut !== undefined && info.params.size > 0) {
        for (const name of info.params) paramsOut.add(name);
      }
      return info.level;
    }
    case "Apply": {
      const operator = expression.operator;
      const args = expression.args;
      if (isBuiltinApply(operator, "Prime") && operator.args.length === 1) {
        levelScanFlags |= LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE;
        return getLevelOnly(
          scope,
          { ...expression, operator: operator.args[0] },
          paramsOut,
          localBase,
        );
      }
      if (operator.kind === "Opaque") {
        let level = 0;
        for (let index = 0; index < args.length; index++) {
          const argLevel = getLevelOnly(scope, args[index], paramsOut, localBase);
          if (argLevel > level) level = argLevel;
        }
        return level;
      }
      if (operator.kind === "Internal") {
        const builtin = operator.builtin;
        if (args.length === 1) {
          const argument = args[0];
          if (builtin === "Prime" || builtin === "StrongPrime") {
            levelScanFlags |=
              builtin === "Prime" ? LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE : LEVEL_FLAG_COALESCE;
            if (getLevelOnly(scope, argument, undefined, localBase) > 1) throw new TlapmBugError();
            return 2;
          }
          if (builtin === "ENABLED") {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
            // Deviation from tlapm: SANY gives ENABLED's argument weight zero, even through user-defined operators.
            if (getLevelOnly(scope, argument, undefined, localBase) > 2) throw new TlapmBugError();
            return 1;
          }
          if (builtin === "UNCHANGED") {
            levelScanFlags |= LEVEL_FLAG_UNCHANGED | LEVEL_FLAG_COALESCE;
            if (getLevelOnly(scope, argument, paramsOut, localBase) > 1) throw new TlapmBugError();
            return 2;
          }
          if (builtin === "BoxTrue" || builtin === "Diamond") {
            levelScanFlags |= LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE;
          } else if (builtin === "BoxFalse") {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
          }
        }
        if (builtin === "Cdot") {
          levelScanFlags |= LEVEL_FLAG_COALESCE;
          for (let index = 0; index < args.length; index++) {
            getLevelOnly(scope, args[index], undefined, localBase);
          }
          return 2;
        }
        if (builtin === "Leadsto") {
          levelScanFlags |= LEVEL_FLAG_COALESCE;
          for (let index = 0; index < args.length; index++) {
            getLevelOnly(scope, args[index], undefined, localBase);
          }
          return 3;
        }
        const entry = BUILTIN_LEVELS[builtin];
        if (!entry) throw new TlapmBugError();
        if (entry[1] !== args.length) {
          throw new TlaProofError("Invalid number of arguments", {
            failure: "Expr.Levels: ARITY",
            locus: expression.location,
          });
        }
        let level = entry[0];
        for (let index = 0; index < args.length; index++) {
          const argLevel = getLevelOnly(scope, args[index], paramsOut, localBase);
          if (argLevel > level) level = argLevel;
        }
        return level;
      }
      let opInfo: LevelInfo;
      if (operator.kind === "Ix") {
        const localCount = localLevelStack.length - localBase;
        if (operator.index <= localCount) {
          const lv = localLevelStack[localLevelStack.length - operator.index];
          if (lv !== 0) levelScanFlags |= LEVEL_FLAG_COALESCE;
          opInfo = getInfo(lv, 0);
        } else {
          const hypScope = getScopeAt(scope, operator.index - 1 - localCount);
          if (!hypScope) throw new TlapmBugError();
          const hyp = hypScope.hyp;
          if (hyp.kind !== "Flex" && !(hyp.kind === "Fresh" && hyp.level === "Constant")) {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
          }
          if (paramsOut !== undefined && hyp.kind === "Fresh") {
            paramsOut.add(hyp.name);
          }
          opInfo = getHypLevel(hypScope);
        }
      } else {
        const fullScope =
          localLevelStack.length > localBase ? flushLocalLevels(scope, localBase) : scope;
        opInfo = getLevelInfo(fullScope, operator);
      }
      const weights = opInfo.weights;
      if (weights.length !== args.length) {
        throw new TlaProofError("Invalid number of arguments", {
          failure: "Expr.Levels: ARITY",
          locus: expression.location,
        });
      }
      let level = opInfo.level;
      if (paramsOut !== undefined && opInfo.params.size > 0) {
        for (const name of opInfo.params) paramsOut.add(name);
      }
      for (let index = 0; index < args.length; index++) {
        const argLevel = getLevelOnly(
          scope,
          args[index],
          weights[index] ? paramsOut : undefined,
          localBase,
        );
        if (weights[index] && argLevel > level) level = argLevel;
      }
      return level;
    }
    case "Sequent": {
      levelScanFlags |= LEVEL_FLAG_BINDER | LEVEL_FLAG_LET_OR_SEQ;
      const fullScope =
        localLevelStack.length > localBase ? flushLocalLevels(scope, localBase) : scope;
      const context = getContextLevel(fullScope, expression.sequent.context);
      const activeLevel = getLevelOnly(context.scope, expression.sequent.active, undefined);
      return activeLevel > context.level ? activeLevel : context.level;
    }
    case "With":
    case "Dot":
    case "Parens":
      return getLevelOnly(scope, expression.expression, paramsOut, localBase);
    case "Let": {
      levelScanFlags |=
        LEVEL_FLAG_SUB |
        LEVEL_FLAG_UNCHANGED |
        LEVEL_FLAG_COMMUTE |
        LEVEL_FLAG_BINDER |
        LEVEL_FLAG_COALESCE |
        LEVEL_FLAG_LET_OR_SEQ |
        LEVEL_FLAG_LET;
      const fullScope =
        localLevelStack.length > localBase ? flushLocalLevels(scope, localBase) : scope;
      return getLevelOnly(
        adjoinAll(fullScope, expression.definitions.map(getLocalDefn)),
        expression.body,
        paramsOut,
      );
    }
    case "If": {
      const c = getLevelOnly(scope, expression.condition, paramsOut, localBase);
      const t = getLevelOnly(scope, expression.consequent, paramsOut, localBase);
      const e = getLevelOnly(scope, expression.alternative, paramsOut, localBase);
      return c > t ? (c > e ? c : e) : t > e ? t : e;
    }
    case "List": {
      let level = 0;
      const items = expression.items;
      for (let index = 0; index < items.length; index++) {
        const itemLevel = getLevelOnly(scope, items[index], paramsOut, localBase);
        if (itemLevel > level) level = itemLevel;
      }
      return level;
    }
    case "Quant":
    case "Fcn": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      let level = 0;
      const bounds = expression.bounds;
      if (paramsOut === undefined) {
        const savedLen = localLevelStack.length;
        try {
          for (let index = 0; index < bounds.length; index++) {
            const bound = bounds[index];
            if (bound.domain.kind === "Domain") {
              const d = getLevelOnly(scope, bound.domain.expression, undefined, localBase);
              if (d > level) level = d;
            }
          }
          for (let index = 0; index < bounds.length; index++) {
            localLevelStack.push(LEVEL_NUMBERS[bounds[index].level]);
          }
          const b = getLevelOnly(scope, expression.body, undefined, localBase);
          return b > level ? b : level;
        } finally {
          localLevelStack.length = savedLen;
        }
      }
      let innerScope =
        localLevelStack.length > localBase ? flushLocalLevels(scope, localBase) : scope;
      for (let index = 0; index < bounds.length; index++) {
        const bound = bounds[index];
        if (bound.domain.kind === "Domain") {
          const d = getLevelOnly(scope, bound.domain.expression, paramsOut, localBase);
          if (d > level) level = d;
        }
        innerScope = adjoin(innerScope, getBoundFresh(bound));
      }
      const b = getLevelOnly(innerScope, expression.body, paramsOut);
      return b > level ? b : level;
    }
    case "SetOf": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      let level = 0;
      const bounds = expression.bounds;
      if (paramsOut === undefined) {
        const savedLen = localLevelStack.length;
        try {
          for (let index = 0; index < bounds.length; index++) {
            const bound = bounds[index];
            if (bound.domain.kind === "Domain") {
              const d = getLevelOnly(scope, bound.domain.expression, undefined, localBase);
              if (d > level) level = d;
            }
          }
          for (let index = 0; index < bounds.length; index++) {
            localLevelStack.push(LEVEL_NUMBERS[bounds[index].level]);
          }
          const e = getLevelOnly(scope, expression.element, undefined, localBase);
          return e > level ? e : level;
        } finally {
          localLevelStack.length = savedLen;
        }
      }
      let innerScope =
        localLevelStack.length > localBase ? flushLocalLevels(scope, localBase) : scope;
      for (let index = 0; index < bounds.length; index++) {
        const bound = bounds[index];
        if (bound.domain.kind === "Domain") {
          const d = getLevelOnly(scope, bound.domain.expression, paramsOut, localBase);
          if (d > level) level = d;
        }
        innerScope = adjoin(innerScope, getBoundFresh(bound));
      }
      const e = getLevelOnly(innerScope, expression.element, paramsOut);
      return e > level ? e : level;
    }
    case "Tquant": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      const savedLen = localLevelStack.length;
      try {
        for (let index = 0; index < expression.names.length; index++) {
          localLevelStack.push(1);
        }
        getLevelOnly(scope, expression.body, undefined, localBase);
      } finally {
        localLevelStack.length = savedLen;
      }
      return 3;
    }
    case "Choose":
    case "SetSt": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      const d = expression.domain
        ? getLevelOnly(scope, expression.domain, paramsOut, localBase)
        : 0;
      if (paramsOut === undefined) {
        const savedLen = localLevelStack.length;
        try {
          localLevelStack.push(0);
          const b = getLevelOnly(scope, expression.body, undefined, localBase);
          return b > d ? b : d;
        } finally {
          localLevelStack.length = savedLen;
        }
      }
      const fullScope =
        localLevelStack.length > localBase ? flushLocalLevels(scope, localBase) : scope;
      const hyp = expression.domain
        ? getBoundedFresh(expression.name, expression.domain)
        : getFresh(expression.name, "Constant");
      const b = getLevelOnly(adjoin(fullScope, hyp), expression.body, paramsOut);
      return b > d ? b : d;
    }
    case "SetEnum":
    case "Tuple": {
      let level = 0;
      const elements = expression.elements;
      for (let index = 0; index < elements.length; index++) {
        const el = getLevelOnly(scope, elements[index], paramsOut, localBase);
        if (el > level) level = el;
      }
      return level;
    }
    case "Product": {
      let level = 0;
      const factors = expression.factors;
      for (let index = 0; index < factors.length; index++) {
        const fl = getLevelOnly(scope, factors[index], paramsOut, localBase);
        if (fl > level) level = fl;
      }
      return level;
    }
    case "FcnApp": {
      let level = getLevelOnly(scope, expression.function, paramsOut, localBase);
      const args = expression.args;
      for (let index = 0; index < args.length; index++) {
        const al = getLevelOnly(scope, args[index], paramsOut, localBase);
        if (al > level) level = al;
      }
      return level;
    }
    case "Arrow": {
      const d = getLevelOnly(scope, expression.domain, paramsOut, localBase);
      const r = getLevelOnly(scope, expression.range, paramsOut, localBase);
      return d > r ? d : r;
    }
    case "Rect":
    case "Record": {
      let level = 0;
      const fields = expression.fields;
      for (let index = 0; index < fields.length; index++) {
        const fl = getLevelOnly(scope, fields[index].value, paramsOut, localBase);
        if (fl > level) level = fl;
      }
      return level;
    }
    case "Except": {
      levelScanFlags |= LEVEL_FLAG_EXCEPT;
      let level = getLevelOnly(scope, expression.function, paramsOut, localBase);
      const specs = expression.specs;
      for (let specIndex = 0; specIndex < specs.length; specIndex++) {
        const spec = specs[specIndex];
        for (let pointIndex = 0; pointIndex < spec.trail.length; pointIndex++) {
          const point = spec.trail[pointIndex];
          if (point.kind === "Apply") {
            const pl = getLevelOnly(scope, point.expression, paramsOut, localBase);
            if (pl > level) level = pl;
          }
        }
        const vl = getLevelOnly(scope, spec.value, paramsOut, localBase);
        if (vl > level) level = vl;
      }
      return level;
    }
    case "Sub": {
      levelScanFlags |= LEVEL_FLAG_SUB | LEVEL_FLAG_COALESCE;
      getLevelOnly(scope, expression.action, paramsOut, localBase);
      getLevelOnly(scope, expression.subscript, paramsOut, localBase);
      return 2;
    }
    case "Tsub": {
      levelScanFlags |= LEVEL_FLAG_SUB | LEVEL_FLAG_COALESCE;
      getLevelOnly(scope, expression.action, undefined, localBase);
      getLevelOnly(scope, expression.subscript, undefined, localBase);
      return 3;
    }
    case "Fair":
      getLevelOnly(scope, expression.action, undefined, localBase);
      getLevelOnly(scope, expression.subscript, undefined, localBase);
      return 3;
    case "Case": {
      let level = 0;
      const arms = expression.arms;
      for (let index = 0; index < arms.length; index++) {
        const arm = arms[index];
        const cl = getLevelOnly(scope, arm.condition, paramsOut, localBase);
        if (cl > level) level = cl;
        const bl = getLevelOnly(scope, arm.body, paramsOut, localBase);
        if (bl > level) level = bl;
      }
      if (expression.other) {
        const ol = getLevelOnly(scope, expression.other, paramsOut, localBase);
        if (ol > level) level = ol;
      }
      return level;
    }
    case "Bang":
    case "At":
      throw new TlapmBugError();
  }
};

export const checkHypLevel = (scope: Scope): number => getHypLevel(scope).level;

export const getExprLevel = (scope: Scope | undefined, expression: Expr): number =>
  getLevelOnly(scope, expression, undefined);

const flatInfoStack: (LevelInfo | undefined)[] = [];
const flatFreshNameStack: (string | undefined)[] = [];
const flatCoalesceStack: number[] = [];
const flatDefnStack: (Defn | undefined)[] = [];

const resolveFlatLocalInfo = (
  hyps: readonly Hyp[],
  infos: readonly LevelInfo[],
  hypCount: number,
  slot: number,
  localBase: number,
): LevelInfo => {
  const existing = flatInfoStack[slot];
  if (existing !== undefined) return existing;
  const def = flatDefnStack[slot];
  if (def === undefined) throw new TlapmBugError();
  const savedLen = flatInfoStack.length;
  const tailLen = savedLen - slot;
  const savedInfos = flatInfoStack.slice(slot, savedLen);
  const savedNames = flatFreshNameStack.slice(slot, savedLen);
  const savedCoalesce = flatCoalesceStack.slice(slot, savedLen);
  const savedDefns = flatDefnStack.slice(slot, savedLen);
  flatInfoStack.length = slot;
  flatFreshNameStack.length = slot;
  flatCoalesceStack.length = slot;
  flatDefnStack.length = slot;
  let info: LevelInfo;
  try {
    info = getDefnLevelInfoFlat(hyps, infos, hypCount, def, localBase);
  } finally {
    flatInfoStack.length = slot;
    flatFreshNameStack.length = slot;
    flatCoalesceStack.length = slot;
    flatDefnStack.length = slot;
    for (let i = 0; i < tailLen; i++) {
      flatInfoStack.push(savedInfos[i]);
      flatFreshNameStack.push(savedNames[i]);
      flatCoalesceStack.push(savedCoalesce[i]);
      flatDefnStack.push(savedDefns[i]);
    }
  }
  flatInfoStack[slot] = info;
  return info;
};

const getDefnLevelInfoFlat = (
  hyps: readonly Hyp[],
  infos: readonly LevelInfo[],
  hypCount: number,
  definition: Defn,
  localBase: number,
): LevelInfo => {
  if (definition.kind === "Recursive") {
    return getInfo(LEVEL_NUMBERS.Constant, definition.shape);
  }
  if (definition.kind !== "Operator" && definition.kind !== "Bpragma") {
    throw new TlapmBugError();
  }
  return getLevelInfoFlat(hyps, infos, hypCount, definition.body, localBase);
};

const getLevelOnlyFlat = (
  hyps: readonly Hyp[],
  infos: readonly LevelInfo[],
  hypCount: number,
  expression: Expr,
  paramsOut: Set<string> | undefined,
  localBase = flatInfoStack.length,
): number => {
  switch (expression.kind) {
    case "Ix": {
      const localCount = flatInfoStack.length - localBase;
      if (expression.index <= localCount) {
        const slot = flatInfoStack.length - expression.index;
        if (paramsOut !== undefined) {
          const freshName = flatFreshNameStack[slot];
          if (freshName !== undefined) paramsOut.add(freshName);
        }
        const info =
          flatInfoStack[slot] ?? resolveFlatLocalInfo(hyps, infos, hypCount, slot, localBase);
        if (paramsOut !== undefined && info.params.size > 0) {
          for (const name of info.params) paramsOut.add(name);
        }
        return info.level;
      }
      const pos = hypCount - (expression.index - localCount);
      if (pos < 0 || pos >= hypCount) throw new TlapmBugError();
      const hyp = hyps[pos];
      if (paramsOut !== undefined && hyp.kind === "Fresh") paramsOut.add(hyp.name);
      const info = infos[pos];
      if (paramsOut !== undefined && info.params.size > 0) {
        for (const name of info.params) paramsOut.add(name);
      }
      return info.level;
    }
    case "Internal": {
      const entry = BUILTIN_LEVELS[expression.builtin];
      if (!entry) throw new TlapmBugError();
      return entry[0];
    }
    case "Opaque":
    case "String":
    case "Num":
      return 0;
    case "Lambda": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      const info = getLevelInfoFlat(hyps, infos, hypCount, expression, localBase);
      if (paramsOut !== undefined && info.params.size > 0) {
        for (const name of info.params) paramsOut.add(name);
      }
      return info.level;
    }
    case "Apply": {
      const operator = expression.operator;
      const args = expression.args;
      if (isBuiltinApply(operator, "Prime") && operator.args.length === 1) {
        levelScanFlags |= LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE;
        return getLevelOnlyFlat(
          hyps,
          infos,
          hypCount,
          { ...expression, operator: operator.args[0] },
          paramsOut,
          localBase,
        );
      }
      if (operator.kind === "Opaque") {
        let level = 0;
        for (let index = 0; index < args.length; index++) {
          const argLevel = getLevelOnlyFlat(
            hyps,
            infos,
            hypCount,
            args[index],
            paramsOut,
            localBase,
          );
          if (argLevel > level) level = argLevel;
        }
        return level;
      }
      if (operator.kind === "Internal") {
        const builtin = operator.builtin;
        if (args.length === 1) {
          const argument = args[0];
          if (builtin === "Prime" || builtin === "StrongPrime") {
            levelScanFlags |=
              builtin === "Prime" ? LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE : LEVEL_FLAG_COALESCE;
            if (getLevelOnlyFlat(hyps, infos, hypCount, argument, undefined, localBase) > 1)
              throw new TlapmBugError();
            return 2;
          }
          if (builtin === "ENABLED") {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
            if (getLevelOnlyFlat(hyps, infos, hypCount, argument, undefined, localBase) > 2)
              throw new TlapmBugError();
            return 1;
          }
          if (builtin === "UNCHANGED") {
            levelScanFlags |= LEVEL_FLAG_UNCHANGED | LEVEL_FLAG_COALESCE;
            if (getLevelOnlyFlat(hyps, infos, hypCount, argument, paramsOut, localBase) > 1)
              throw new TlapmBugError();
            return 2;
          }
          if (builtin === "BoxTrue" || builtin === "Diamond") {
            levelScanFlags |= LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE;
          } else if (builtin === "BoxFalse") {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
          }
        }
        if (builtin === "Cdot") {
          levelScanFlags |= LEVEL_FLAG_COALESCE;
          for (let index = 0; index < args.length; index++) {
            getLevelOnlyFlat(hyps, infos, hypCount, args[index], undefined, localBase);
          }
          return 2;
        }
        if (builtin === "Leadsto") {
          levelScanFlags |= LEVEL_FLAG_COALESCE;
          for (let index = 0; index < args.length; index++) {
            getLevelOnlyFlat(hyps, infos, hypCount, args[index], undefined, localBase);
          }
          return 3;
        }
        const entry = BUILTIN_LEVELS[builtin];
        if (!entry) throw new TlapmBugError();
        if (entry[1] !== args.length) {
          throw new TlaProofError("Invalid number of arguments", {
            failure: "Expr.Levels: ARITY",
            locus: expression.location,
          });
        }
        let level = entry[0];
        for (let index = 0; index < args.length; index++) {
          const argLevel = getLevelOnlyFlat(
            hyps,
            infos,
            hypCount,
            args[index],
            paramsOut,
            localBase,
          );
          if (argLevel > level) level = argLevel;
        }
        return level;
      }
      let opInfo: LevelInfo;
      if (operator.kind === "Ix") {
        const localCount = flatInfoStack.length - localBase;
        if (operator.index <= localCount) {
          const slot = flatInfoStack.length - operator.index;
          if (flatCoalesceStack[slot] !== 0) levelScanFlags |= LEVEL_FLAG_COALESCE;
          if (paramsOut !== undefined) {
            const freshName = flatFreshNameStack[slot];
            if (freshName !== undefined) paramsOut.add(freshName);
          }
          opInfo =
            flatInfoStack[slot] ?? resolveFlatLocalInfo(hyps, infos, hypCount, slot, localBase);
        } else {
          const pos = hypCount - (operator.index - localCount);
          if (pos < 0 || pos >= hypCount) throw new TlapmBugError();
          const hyp = hyps[pos];
          if (hyp.kind !== "Flex" && !(hyp.kind === "Fresh" && hyp.level === "Constant")) {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
          }
          if (paramsOut !== undefined && hyp.kind === "Fresh") paramsOut.add(hyp.name);
          opInfo = infos[pos];
        }
      } else {
        opInfo = getLevelInfoFlat(hyps, infos, hypCount, operator, localBase);
      }
      const weights = opInfo.weights;
      if (weights.length !== args.length) {
        throw new TlaProofError("Invalid number of arguments", {
          failure: "Expr.Levels: ARITY",
          locus: expression.location,
        });
      }
      let level = opInfo.level;
      if (paramsOut !== undefined && opInfo.params.size > 0) {
        for (const name of opInfo.params) paramsOut.add(name);
      }
      for (let index = 0; index < args.length; index++) {
        const argLevel = getLevelOnlyFlat(
          hyps,
          infos,
          hypCount,
          args[index],
          weights[index] ? paramsOut : undefined,
          localBase,
        );
        if (weights[index] && argLevel > level) level = argLevel;
      }
      return level;
    }
    case "Sequent": {
      levelScanFlags |= LEVEL_FLAG_BINDER | LEVEL_FLAG_LET_OR_SEQ;
      const savedLen = flatInfoStack.length;
      const seqContext = expression.sequent.context;
      let maxLevel = 0;
      try {
        for (let i = 0; i < seqContext.length; i++) {
          const h = seqContext[i];
          let hInfo: LevelInfo;
          let freshName: string | undefined;
          let coalesce: number;
          switch (h.kind) {
            case "Flex":
              hInfo = STATIC_INFOS[1][0];
              freshName = undefined;
              coalesce = 0;
              break;
            case "Fresh":
              if (h.domain !== undefined) {
                levelScanFlags |=
                  LEVEL_FLAG_SUB | LEVEL_FLAG_UNCHANGED | LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE;
              }
              hInfo = getInfo(LEVEL_NUMBERS[h.level], h.shape);
              freshName = h.name;
              coalesce = h.level === "Constant" ? 0 : 1;
              break;
            case "Defn":
              hInfo = getDefnLevelInfoFlat(hyps, infos, hypCount, h.definition, localBase);
              freshName = undefined;
              coalesce = 1;
              break;
            case "Fact":
              hInfo = getInfo(
                getLevelOnlyFlat(hyps, infos, hypCount, h.expression, undefined, localBase),
              );
              freshName = undefined;
              coalesce = 1;
              break;
          }
          if (hInfo.level > maxLevel) maxLevel = hInfo.level;
          flatInfoStack.push(hInfo);
          flatFreshNameStack.push(freshName);
          flatCoalesceStack.push(coalesce);
          flatDefnStack.push(undefined);
        }
        const activeLevel = getLevelOnlyFlat(
          hyps,
          infos,
          hypCount,
          expression.sequent.active,
          undefined,
          localBase,
        );
        return activeLevel > maxLevel ? activeLevel : maxLevel;
      } finally {
        flatInfoStack.length = savedLen;
        flatFreshNameStack.length = savedLen;
        flatCoalesceStack.length = savedLen;
        flatDefnStack.length = savedLen;
      }
    }
    case "With":
    case "Dot":
    case "Parens":
      return getLevelOnlyFlat(hyps, infos, hypCount, expression.expression, paramsOut, localBase);
    case "Let": {
      levelScanFlags |=
        LEVEL_FLAG_SUB |
        LEVEL_FLAG_UNCHANGED |
        LEVEL_FLAG_COMMUTE |
        LEVEL_FLAG_BINDER |
        LEVEL_FLAG_COALESCE |
        LEVEL_FLAG_LET_OR_SEQ |
        LEVEL_FLAG_LET;
      const savedLen = flatInfoStack.length;
      const defs = expression.definitions;
      try {
        for (let i = 0; i < defs.length; i++) {
          flatInfoStack.push(undefined);
          flatFreshNameStack.push(undefined);
          flatCoalesceStack.push(1);
          flatDefnStack.push(defs[i]);
        }
        return getLevelOnlyFlat(hyps, infos, hypCount, expression.body, paramsOut, localBase);
      } finally {
        flatInfoStack.length = savedLen;
        flatFreshNameStack.length = savedLen;
        flatCoalesceStack.length = savedLen;
        flatDefnStack.length = savedLen;
      }
    }
    case "If": {
      const c = getLevelOnlyFlat(hyps, infos, hypCount, expression.condition, paramsOut, localBase);
      const t = getLevelOnlyFlat(
        hyps,
        infos,
        hypCount,
        expression.consequent,
        paramsOut,
        localBase,
      );
      const e = getLevelOnlyFlat(
        hyps,
        infos,
        hypCount,
        expression.alternative,
        paramsOut,
        localBase,
      );
      return c > t ? (c > e ? c : e) : t > e ? t : e;
    }
    case "List": {
      let level = 0;
      const items = expression.items;
      for (let index = 0; index < items.length; index++) {
        const itemLevel = getLevelOnlyFlat(
          hyps,
          infos,
          hypCount,
          items[index],
          paramsOut,
          localBase,
        );
        if (itemLevel > level) level = itemLevel;
      }
      return level;
    }
    case "Quant":
    case "Fcn": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      let level = 0;
      const bounds = expression.bounds;
      const savedLen = flatInfoStack.length;
      try {
        for (let index = 0; index < bounds.length; index++) {
          const bound = bounds[index];
          if (bound.domain.kind === "Domain") {
            const d = getLevelOnlyFlat(
              hyps,
              infos,
              hypCount,
              bound.domain.expression,
              paramsOut,
              localBase,
            );
            if (d > level) level = d;
          }
        }
        for (let index = 0; index < bounds.length; index++) {
          const bound = bounds[index];
          const lv = LEVEL_NUMBERS[bound.level];
          flatInfoStack.push(STATIC_INFOS[lv][0]);
          flatFreshNameStack.push(bound.name);
          flatCoalesceStack.push(bound.level === "Constant" ? 0 : 1);
          flatDefnStack.push(undefined);
        }
        const b = getLevelOnlyFlat(hyps, infos, hypCount, expression.body, paramsOut, localBase);
        return b > level ? b : level;
      } finally {
        flatInfoStack.length = savedLen;
        flatFreshNameStack.length = savedLen;
        flatCoalesceStack.length = savedLen;
        flatDefnStack.length = savedLen;
      }
    }
    case "SetOf": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      let level = 0;
      const bounds = expression.bounds;
      const savedLen = flatInfoStack.length;
      try {
        for (let index = 0; index < bounds.length; index++) {
          const bound = bounds[index];
          if (bound.domain.kind === "Domain") {
            const d = getLevelOnlyFlat(
              hyps,
              infos,
              hypCount,
              bound.domain.expression,
              paramsOut,
              localBase,
            );
            if (d > level) level = d;
          }
        }
        for (let index = 0; index < bounds.length; index++) {
          const bound = bounds[index];
          const lv = LEVEL_NUMBERS[bound.level];
          flatInfoStack.push(STATIC_INFOS[lv][0]);
          flatFreshNameStack.push(bound.name);
          flatCoalesceStack.push(bound.level === "Constant" ? 0 : 1);
          flatDefnStack.push(undefined);
        }
        const e = getLevelOnlyFlat(hyps, infos, hypCount, expression.element, paramsOut, localBase);
        return e > level ? e : level;
      } finally {
        flatInfoStack.length = savedLen;
        flatFreshNameStack.length = savedLen;
        flatCoalesceStack.length = savedLen;
        flatDefnStack.length = savedLen;
      }
    }
    case "Tquant": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      const savedLen = flatInfoStack.length;
      try {
        for (let index = 0; index < expression.names.length; index++) {
          flatInfoStack.push(STATIC_INFOS[1][0]);
          flatFreshNameStack.push(undefined);
          flatCoalesceStack.push(0);
          flatDefnStack.push(undefined);
        }
        getLevelOnlyFlat(hyps, infos, hypCount, expression.body, undefined, localBase);
      } finally {
        flatInfoStack.length = savedLen;
        flatFreshNameStack.length = savedLen;
        flatCoalesceStack.length = savedLen;
        flatDefnStack.length = savedLen;
      }
      return 3;
    }
    case "Choose":
    case "SetSt": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      const d = expression.domain
        ? getLevelOnlyFlat(hyps, infos, hypCount, expression.domain, paramsOut, localBase)
        : 0;
      const savedLen = flatInfoStack.length;
      try {
        flatInfoStack.push(STATIC_INFOS[0][0]);
        flatFreshNameStack.push(expression.name);
        flatCoalesceStack.push(0);
        flatDefnStack.push(undefined);
        const b = getLevelOnlyFlat(hyps, infos, hypCount, expression.body, paramsOut, localBase);
        return b > d ? b : d;
      } finally {
        flatInfoStack.length = savedLen;
        flatFreshNameStack.length = savedLen;
        flatCoalesceStack.length = savedLen;
        flatDefnStack.length = savedLen;
      }
    }
    case "SetEnum":
    case "Tuple": {
      let level = 0;
      const elements = expression.elements;
      for (let index = 0; index < elements.length; index++) {
        const el = getLevelOnlyFlat(hyps, infos, hypCount, elements[index], paramsOut, localBase);
        if (el > level) level = el;
      }
      return level;
    }
    case "Product": {
      let level = 0;
      const factors = expression.factors;
      for (let index = 0; index < factors.length; index++) {
        const fl = getLevelOnlyFlat(hyps, infos, hypCount, factors[index], paramsOut, localBase);
        if (fl > level) level = fl;
      }
      return level;
    }
    case "FcnApp": {
      let level = getLevelOnlyFlat(
        hyps,
        infos,
        hypCount,
        expression.function,
        paramsOut,
        localBase,
      );
      const args = expression.args;
      for (let index = 0; index < args.length; index++) {
        const al = getLevelOnlyFlat(hyps, infos, hypCount, args[index], paramsOut, localBase);
        if (al > level) level = al;
      }
      return level;
    }
    case "Arrow": {
      const d = getLevelOnlyFlat(hyps, infos, hypCount, expression.domain, paramsOut, localBase);
      const r = getLevelOnlyFlat(hyps, infos, hypCount, expression.range, paramsOut, localBase);
      return d > r ? d : r;
    }
    case "Rect":
    case "Record": {
      let level = 0;
      const fields = expression.fields;
      for (let index = 0; index < fields.length; index++) {
        const fl = getLevelOnlyFlat(
          hyps,
          infos,
          hypCount,
          fields[index].value,
          paramsOut,
          localBase,
        );
        if (fl > level) level = fl;
      }
      return level;
    }
    case "Except": {
      levelScanFlags |= LEVEL_FLAG_EXCEPT;
      let level = getLevelOnlyFlat(
        hyps,
        infos,
        hypCount,
        expression.function,
        paramsOut,
        localBase,
      );
      const specs = expression.specs;
      for (let specIndex = 0; specIndex < specs.length; specIndex++) {
        const spec = specs[specIndex];
        for (let pointIndex = 0; pointIndex < spec.trail.length; pointIndex++) {
          const point = spec.trail[pointIndex];
          if (point.kind === "Apply") {
            const pl = getLevelOnlyFlat(
              hyps,
              infos,
              hypCount,
              point.expression,
              paramsOut,
              localBase,
            );
            if (pl > level) level = pl;
          }
        }
        const vl = getLevelOnlyFlat(hyps, infos, hypCount, spec.value, paramsOut, localBase);
        if (vl > level) level = vl;
      }
      return level;
    }
    case "Sub": {
      levelScanFlags |= LEVEL_FLAG_SUB | LEVEL_FLAG_COALESCE;
      getLevelOnlyFlat(hyps, infos, hypCount, expression.action, paramsOut, localBase);
      getLevelOnlyFlat(hyps, infos, hypCount, expression.subscript, paramsOut, localBase);
      return 2;
    }
    case "Tsub": {
      levelScanFlags |= LEVEL_FLAG_SUB | LEVEL_FLAG_COALESCE;
      getLevelOnlyFlat(hyps, infos, hypCount, expression.action, undefined, localBase);
      getLevelOnlyFlat(hyps, infos, hypCount, expression.subscript, undefined, localBase);
      return 3;
    }
    case "Fair":
      getLevelOnlyFlat(hyps, infos, hypCount, expression.action, undefined, localBase);
      getLevelOnlyFlat(hyps, infos, hypCount, expression.subscript, undefined, localBase);
      return 3;
    case "Case": {
      let level = 0;
      const arms = expression.arms;
      for (let index = 0; index < arms.length; index++) {
        const arm = arms[index];
        const cl = getLevelOnlyFlat(hyps, infos, hypCount, arm.condition, paramsOut, localBase);
        if (cl > level) level = cl;
        const bl = getLevelOnlyFlat(hyps, infos, hypCount, arm.body, paramsOut, localBase);
        if (bl > level) level = bl;
      }
      if (expression.other) {
        const ol = getLevelOnlyFlat(hyps, infos, hypCount, expression.other, paramsOut, localBase);
        if (ol > level) level = ol;
      }
      return level;
    }
    case "Bang":
    case "At":
      throw new TlapmBugError();
  }
};

const getLevelInfoFlat = (
  hyps: readonly Hyp[],
  infos: readonly LevelInfo[],
  hypCount: number,
  expression: Expr,
  localBase = flatInfoStack.length,
): LevelInfo => {
  if (expression.kind === "Lambda") {
    levelScanFlags |= LEVEL_FLAG_BINDER;
    const params = expression.params;
    const bodyParams = new Set<string>();
    const savedLen = flatInfoStack.length;
    let level: number;
    try {
      for (let index = 0; index < params.length; index++) {
        const param = params[index];
        flatInfoStack.push(getInfo(0, param.shape));
        flatFreshNameStack.push(param.name);
        flatCoalesceStack.push(1);
        flatDefnStack.push(undefined);
      }
      level = getLevelOnlyFlat(hyps, infos, hypCount, expression.body, bodyParams, localBase);
    } finally {
      flatInfoStack.length = savedLen;
      flatFreshNameStack.length = savedLen;
      flatCoalesceStack.length = savedLen;
      flatDefnStack.length = savedLen;
    }
    if (bodyParams.size === 0) {
      return {
        level,
        weights: Array.from({ length: params.length }, () => false),
        params: EMPTY_PARAMS,
      };
    }
    const weights: boolean[] = [];
    for (let index = 0; index < params.length; index++) {
      const name = params[index].name;
      weights.push(bodyParams.has(name));
      bodyParams.delete(name);
    }
    return {
      level,
      weights,
      params: bodyParams.size === 0 ? EMPTY_PARAMS : bodyParams,
    };
  }
  if (expression.kind === "Ix") {
    const localCount = flatInfoStack.length - localBase;
    if (expression.index <= localCount) {
      const slot = flatInfoStack.length - expression.index;
      return flatInfoStack[slot] ?? resolveFlatLocalInfo(hyps, infos, hypCount, slot, localBase);
    }
    const pos = hypCount - (expression.index - localCount);
    if (pos < 0 || pos >= hypCount) throw new TlapmBugError();
    return infos[pos];
  }
  if (expression.kind === "Internal") {
    const entry = BUILTIN_LEVELS[expression.builtin];
    if (!entry) throw new TlapmBugError();
    return getInfo(entry[0], entry[1]);
  }
  return getInfo(getLevelOnlyFlat(hyps, infos, hypCount, expression, undefined, localBase));
};

export const getHypLevelInfoFlat = (
  hyps: readonly Hyp[],
  infos: readonly LevelInfo[],
  hypCount: number,
  hyp: Hyp,
): LevelInfo => {
  switch (hyp.kind) {
    case "Flex":
      return STATIC_INFOS[1][0];
    case "Fresh":
      return getInfo(LEVEL_NUMBERS[hyp.level], hyp.shape);
    case "Defn":
      return getDefnLevelInfoFlat(hyps, infos, hypCount, hyp.definition, flatInfoStack.length);
    case "Fact":
      return getInfo(getLevelOnlyFlat(hyps, infos, hypCount, hyp.expression, undefined));
  }
};

export const getExprLevelFlat = (
  hyps: readonly Hyp[],
  infos: readonly LevelInfo[],
  hypCount: number,
  expression: Expr,
): number => getLevelOnlyFlat(hyps, infos, hypCount, expression, undefined);

export const getContextLevel = (scope: Scope | undefined, hyps: Hyp[]) => {
  let current = scope;
  let maxLevel = 0;
  for (let index = 0; index < hyps.length; index++) {
    const hyp = hyps[index];
    if (hyp.kind === "Fresh" && hyp.domain !== undefined) {
      levelScanFlags |=
        LEVEL_FLAG_SUB | LEVEL_FLAG_UNCHANGED | LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE;
    }
    current = adjoin(current, hyp);
    const level = getHypLevel(current).level;
    if (level > maxLevel) maxLevel = level;
  }
  return { scope: current, level: maxLevel };
};

export const getLevelInfo = (scope: Scope | undefined, expression: Expr): LevelInfo => {
  if (expression.kind === "Lambda") {
    levelScanFlags |= LEVEL_FLAG_BINDER;
    const params = expression.params;
    const bodyParams = new Set<string>();
    const level = getLevelOnly(
      adjoinAll(scope, params.map(getParamFresh)),
      expression.body,
      bodyParams,
    );
    if (bodyParams.size === 0) {
      return {
        level,
        weights: Array.from({ length: params.length }, () => false),
        params: EMPTY_PARAMS,
      };
    }
    const weights: boolean[] = [];
    for (let index = 0; index < params.length; index++) {
      const name = params[index].name;
      weights.push(bodyParams.has(name));
      bodyParams.delete(name);
    }
    return {
      level,
      weights,
      params: bodyParams.size === 0 ? EMPTY_PARAMS : bodyParams,
    };
  }
  if (expression.kind === "Ix") {
    const hypScope = getScopeAt(scope, expression.index - 1);
    if (!hypScope) throw new TlapmBugError();
    return getHypLevel(hypScope);
  }
  if (expression.kind === "Internal") {
    const entry = BUILTIN_LEVELS[expression.builtin];
    if (!entry) throw new TlapmBugError();
    return getInfo(entry[0], entry[1]);
  }
  return getInfo(getLevelOnly(scope, expression, undefined));
};
