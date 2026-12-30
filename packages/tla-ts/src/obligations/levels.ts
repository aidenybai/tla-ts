import { TlaProofError, TlapmBugError } from "../errors";
import {
  adjoin,
  getHyp,
  getScopeAt,
  isBuiltinApply,
  type Bound,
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

export interface LeveledHyps {
  hyps: readonly Hyp[];
  infos: readonly LevelInfo[];
  size: number;
}

type LevelContext = Scope | LeveledHyps | undefined;

const getHypLevel = (scope: Scope): LevelInfo =>
  (scope.hypLevel ??= getHypLevelInfo(scope.rest, scope.hyp));

const getContextHyp = (context: LevelContext, index: number): Hyp => {
  if (context === undefined || index > context.size) throw new TlapmBugError();
  return "infos" in context ? context.hyps[context.size - index] : getHyp(context, index);
};

const getContextInfo = (context: LevelContext, index: number): LevelInfo => {
  if (context === undefined || index > context.size) throw new TlapmBugError();
  if ("infos" in context) return context.infos[context.size - index];
  const hypScope = getScopeAt(context, index - 1);
  if (hypScope === undefined) throw new TlapmBugError();
  return getHypLevel(hypScope);
};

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

interface LocalHyp {
  info: LevelInfo | undefined;
  freshName: string | undefined;
  isCoalescing: boolean;
  definition: Defn | undefined;
  size: number;
  rest: LocalHyp | undefined;
}

const bindLocal = (
  rest: LocalHyp | undefined,
  info: LevelInfo,
  freshName: string | undefined,
  isCoalescing: boolean,
): LocalHyp => ({
  info,
  freshName,
  isCoalescing,
  definition: undefined,
  size: rest === undefined ? 1 : rest.size + 1,
  rest,
});

const bindBounds = (locals: LocalHyp | undefined, bounds: readonly Bound[]) => {
  let inner = locals;
  for (let index = 0; index < bounds.length; index++) {
    const bound = bounds[index];
    inner = bindLocal(
      inner,
      STATIC_INFOS[LEVEL_NUMBERS[bound.level]][0],
      bound.name,
      bound.level !== "Constant",
    );
  }
  return inner;
};

const getLocal = (locals: LocalHyp | undefined, index: number): LocalHyp | undefined => {
  if (locals === undefined || index > locals.size) return undefined;
  let local: LocalHyp | undefined = locals;
  for (let remaining = index; remaining > 1; remaining--) local = local?.rest;
  return local;
};

const getLocalInfo = (context: LevelContext, local: LocalHyp): LevelInfo => {
  if (local.info !== undefined) return local.info;
  if (local.definition === undefined) throw new TlapmBugError();
  return (local.info = getDefnLevelInfo(context, local.definition, local.rest));
};

const getDefnLevelInfo = (
  context: LevelContext,
  definition: Defn,
  locals: LocalHyp | undefined,
): LevelInfo => {
  if (definition.kind === "Recursive") {
    return getInfo(LEVEL_NUMBERS.Constant, definition.shape);
  }
  if (definition.kind !== "Operator" && definition.kind !== "Bpragma") {
    throw new TlapmBugError();
  }
  return getLevelInfo(context, definition.body, locals);
};

const getLevelOnly = (
  context: LevelContext,
  expression: Expr,
  paramsOut: Set<string> | undefined,
  locals?: LocalHyp,
): number => {
  switch (expression.kind) {
    case "Ix": {
      const local = getLocal(locals, expression.index);
      if (local !== undefined) {
        if (paramsOut !== undefined && local.freshName !== undefined)
          paramsOut.add(local.freshName);
        const info = getLocalInfo(context, local);
        if (paramsOut !== undefined && info.params.size > 0) {
          for (const name of info.params) paramsOut.add(name);
        }
        return info.level;
      }
      const index = expression.index - (locals === undefined ? 0 : locals.size);
      if (paramsOut !== undefined) {
        const hyp = getContextHyp(context, index);
        if (hyp.kind === "Fresh") paramsOut.add(hyp.name);
      }
      const info = getContextInfo(context, index);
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
      const info = getLevelInfo(context, expression, locals);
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
          context,
          { ...expression, operator: operator.args[0] },
          paramsOut,
          locals,
        );
      }
      if (operator.kind === "Opaque") {
        let level = 0;
        for (let index = 0; index < args.length; index++) {
          const argLevel = getLevelOnly(context, args[index], paramsOut, locals);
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
            if (getLevelOnly(context, argument, undefined, locals) > 1) throw new TlapmBugError();
            return 2;
          }
          if (builtin === "ENABLED") {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
            // Deviation from tlapm: SANY gives ENABLED's argument weight zero, even through user-defined operators.
            if (getLevelOnly(context, argument, undefined, locals) > 2) throw new TlapmBugError();
            return 1;
          }
          if (builtin === "UNCHANGED") {
            levelScanFlags |= LEVEL_FLAG_UNCHANGED | LEVEL_FLAG_COALESCE;
            if (getLevelOnly(context, argument, paramsOut, locals) > 1) throw new TlapmBugError();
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
            getLevelOnly(context, args[index], undefined, locals);
          }
          return 2;
        }
        if (builtin === "Leadsto") {
          levelScanFlags |= LEVEL_FLAG_COALESCE;
          for (let index = 0; index < args.length; index++) {
            getLevelOnly(context, args[index], undefined, locals);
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
          const argLevel = getLevelOnly(context, args[index], paramsOut, locals);
          if (argLevel > level) level = argLevel;
        }
        return level;
      }
      let opInfo: LevelInfo;
      if (operator.kind === "Ix") {
        const local = getLocal(locals, operator.index);
        if (local !== undefined) {
          if (local.isCoalescing) levelScanFlags |= LEVEL_FLAG_COALESCE;
          if (paramsOut !== undefined && local.freshName !== undefined)
            paramsOut.add(local.freshName);
          opInfo = getLocalInfo(context, local);
        } else {
          const index = operator.index - (locals === undefined ? 0 : locals.size);
          const hyp = getContextHyp(context, index);
          if (hyp.kind !== "Flex" && !(hyp.kind === "Fresh" && hyp.level === "Constant")) {
            levelScanFlags |= LEVEL_FLAG_COALESCE;
          }
          if (paramsOut !== undefined && hyp.kind === "Fresh") paramsOut.add(hyp.name);
          opInfo = getContextInfo(context, index);
        }
      } else {
        opInfo = getLevelInfo(context, operator, locals);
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
          context,
          args[index],
          weights[index] ? paramsOut : undefined,
          locals,
        );
        if (weights[index] && argLevel > level) level = argLevel;
      }
      return level;
    }
    case "Sequent": {
      levelScanFlags |= LEVEL_FLAG_BINDER | LEVEL_FLAG_LET_OR_SEQ;
      const hyps = expression.sequent.context;
      let inner = locals;
      let maxLevel = 0;
      for (let index = 0; index < hyps.length; index++) {
        const hyp = hyps[index];
        if (hyp.kind === "Fresh" && hyp.domain !== undefined) {
          levelScanFlags |=
            LEVEL_FLAG_SUB | LEVEL_FLAG_UNCHANGED | LEVEL_FLAG_COMMUTE | LEVEL_FLAG_COALESCE;
        }
        const info = getHypLevelInfo(context, hyp, inner);
        if (info.level > maxLevel) maxLevel = info.level;
        inner = bindLocal(
          inner,
          info,
          hyp.kind === "Fresh" ? hyp.name : undefined,
          hyp.kind !== "Flex" && !(hyp.kind === "Fresh" && hyp.level === "Constant"),
        );
      }
      const activeLevel = getLevelOnly(context, expression.sequent.active, undefined, inner);
      return activeLevel > maxLevel ? activeLevel : maxLevel;
    }
    case "With":
    case "Dot":
    case "Parens":
      return getLevelOnly(context, expression.expression, paramsOut, locals);
    case "Let": {
      levelScanFlags |=
        LEVEL_FLAG_SUB |
        LEVEL_FLAG_UNCHANGED |
        LEVEL_FLAG_COMMUTE |
        LEVEL_FLAG_BINDER |
        LEVEL_FLAG_COALESCE |
        LEVEL_FLAG_LET_OR_SEQ |
        LEVEL_FLAG_LET;
      const definitions = expression.definitions;
      let inner = locals;
      for (let index = 0; index < definitions.length; index++) {
        inner = {
          info: undefined,
          freshName: undefined,
          isCoalescing: true,
          definition: definitions[index],
          size: inner === undefined ? 1 : inner.size + 1,
          rest: inner,
        };
      }
      return getLevelOnly(context, expression.body, paramsOut, inner);
    }
    case "If": {
      const condition = getLevelOnly(context, expression.condition, paramsOut, locals);
      const consequent = getLevelOnly(context, expression.consequent, paramsOut, locals);
      const alternative = getLevelOnly(context, expression.alternative, paramsOut, locals);
      return Math.max(condition, consequent, alternative);
    }
    case "List": {
      let level = 0;
      const items = expression.items;
      for (let index = 0; index < items.length; index++) {
        const itemLevel = getLevelOnly(context, items[index], paramsOut, locals);
        if (itemLevel > level) level = itemLevel;
      }
      return level;
    }
    case "Quant":
    case "Fcn": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      let level = 0;
      const bounds = expression.bounds;
      for (let index = 0; index < bounds.length; index++) {
        const domain = bounds[index].domain;
        if (domain.kind === "Domain") {
          const domainLevel = getLevelOnly(context, domain.expression, paramsOut, locals);
          if (domainLevel > level) level = domainLevel;
        }
      }
      const bodyLevel = getLevelOnly(
        context,
        expression.body,
        paramsOut,
        bindBounds(locals, bounds),
      );
      return bodyLevel > level ? bodyLevel : level;
    }
    case "SetOf": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      let level = 0;
      const bounds = expression.bounds;
      for (let index = 0; index < bounds.length; index++) {
        const domain = bounds[index].domain;
        if (domain.kind === "Domain") {
          const domainLevel = getLevelOnly(context, domain.expression, paramsOut, locals);
          if (domainLevel > level) level = domainLevel;
        }
      }
      const elementLevel = getLevelOnly(
        context,
        expression.element,
        paramsOut,
        bindBounds(locals, bounds),
      );
      return elementLevel > level ? elementLevel : level;
    }
    case "Tquant": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      let inner = locals;
      for (let index = 0; index < expression.names.length; index++) {
        inner = bindLocal(inner, STATIC_INFOS[1][0], undefined, false);
      }
      getLevelOnly(context, expression.body, undefined, inner);
      return 3;
    }
    case "Choose":
    case "SetSt": {
      levelScanFlags |= LEVEL_FLAG_BINDER;
      const domainLevel = expression.domain
        ? getLevelOnly(context, expression.domain, paramsOut, locals)
        : 0;
      const bodyLevel = getLevelOnly(
        context,
        expression.body,
        paramsOut,
        bindLocal(locals, STATIC_INFOS[0][0], expression.name, false),
      );
      return bodyLevel > domainLevel ? bodyLevel : domainLevel;
    }
    case "SetEnum":
    case "Tuple": {
      let level = 0;
      const elements = expression.elements;
      for (let index = 0; index < elements.length; index++) {
        const elementLevel = getLevelOnly(context, elements[index], paramsOut, locals);
        if (elementLevel > level) level = elementLevel;
      }
      return level;
    }
    case "Product": {
      let level = 0;
      const factors = expression.factors;
      for (let index = 0; index < factors.length; index++) {
        const factorLevel = getLevelOnly(context, factors[index], paramsOut, locals);
        if (factorLevel > level) level = factorLevel;
      }
      return level;
    }
    case "FcnApp": {
      let level = getLevelOnly(context, expression.function, paramsOut, locals);
      const args = expression.args;
      for (let index = 0; index < args.length; index++) {
        const argLevel = getLevelOnly(context, args[index], paramsOut, locals);
        if (argLevel > level) level = argLevel;
      }
      return level;
    }
    case "Arrow": {
      const domainLevel = getLevelOnly(context, expression.domain, paramsOut, locals);
      const rangeLevel = getLevelOnly(context, expression.range, paramsOut, locals);
      return domainLevel > rangeLevel ? domainLevel : rangeLevel;
    }
    case "Rect":
    case "Record": {
      let level = 0;
      const fields = expression.fields;
      for (let index = 0; index < fields.length; index++) {
        const fieldLevel = getLevelOnly(context, fields[index].value, paramsOut, locals);
        if (fieldLevel > level) level = fieldLevel;
      }
      return level;
    }
    case "Except": {
      levelScanFlags |= LEVEL_FLAG_EXCEPT;
      let level = getLevelOnly(context, expression.function, paramsOut, locals);
      const specs = expression.specs;
      for (let specIndex = 0; specIndex < specs.length; specIndex++) {
        const spec = specs[specIndex];
        for (let pointIndex = 0; pointIndex < spec.trail.length; pointIndex++) {
          const point = spec.trail[pointIndex];
          if (point.kind === "Apply") {
            const pointLevel = getLevelOnly(context, point.expression, paramsOut, locals);
            if (pointLevel > level) level = pointLevel;
          }
        }
        const valueLevel = getLevelOnly(context, spec.value, paramsOut, locals);
        if (valueLevel > level) level = valueLevel;
      }
      return level;
    }
    case "Sub": {
      levelScanFlags |= LEVEL_FLAG_SUB | LEVEL_FLAG_COALESCE;
      getLevelOnly(context, expression.action, paramsOut, locals);
      getLevelOnly(context, expression.subscript, paramsOut, locals);
      return 2;
    }
    case "Tsub": {
      levelScanFlags |= LEVEL_FLAG_SUB | LEVEL_FLAG_COALESCE;
      getLevelOnly(context, expression.action, undefined, locals);
      getLevelOnly(context, expression.subscript, undefined, locals);
      return 3;
    }
    case "Fair":
      getLevelOnly(context, expression.action, undefined, locals);
      getLevelOnly(context, expression.subscript, undefined, locals);
      return 3;
    case "Case": {
      let level = 0;
      const arms = expression.arms;
      for (let index = 0; index < arms.length; index++) {
        const arm = arms[index];
        const conditionLevel = getLevelOnly(context, arm.condition, paramsOut, locals);
        if (conditionLevel > level) level = conditionLevel;
        const bodyLevel = getLevelOnly(context, arm.body, paramsOut, locals);
        if (bodyLevel > level) level = bodyLevel;
      }
      if (expression.other) {
        const otherLevel = getLevelOnly(context, expression.other, paramsOut, locals);
        if (otherLevel > level) level = otherLevel;
      }
      return level;
    }
    case "Bang":
    case "At":
      throw new TlapmBugError();
  }
};

export const getLevelInfo = (
  context: LevelContext,
  expression: Expr,
  locals?: LocalHyp,
): LevelInfo => {
  if (expression.kind === "Lambda") {
    levelScanFlags |= LEVEL_FLAG_BINDER;
    const params = expression.params;
    const bodyParams = new Set<string>();
    let inner = locals;
    for (let index = 0; index < params.length; index++) {
      const param = params[index];
      inner = bindLocal(inner, getInfo(0, param.shape), param.name, true);
    }
    const level = getLevelOnly(context, expression.body, bodyParams, inner);
    if (bodyParams.size === 0) {
      return {
        level,
        weights: Array.from({ length: params.length }, () => false),
        params: EMPTY_PARAMS,
      };
    }
    // tlapm finds a parameter's uses by name, so an outer variable with the same name counts as one.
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
    const local = getLocal(locals, expression.index);
    return local === undefined
      ? getContextInfo(context, expression.index - (locals === undefined ? 0 : locals.size))
      : getLocalInfo(context, local);
  }
  if (expression.kind === "Internal") {
    const entry = BUILTIN_LEVELS[expression.builtin];
    if (!entry) throw new TlapmBugError();
    return getInfo(entry[0], entry[1]);
  }
  return getInfo(getLevelOnly(context, expression, undefined, locals));
};

export const getHypLevelInfo = (context: LevelContext, hyp: Hyp, locals?: LocalHyp): LevelInfo => {
  switch (hyp.kind) {
    case "Flex":
      return STATIC_INFOS[1][0];
    case "Fresh":
      return getInfo(LEVEL_NUMBERS[hyp.level], hyp.shape);
    case "Defn":
      return getDefnLevelInfo(context, hyp.definition, locals);
    case "Fact":
      return getInfo(getLevelOnly(context, hyp.expression, undefined, locals));
  }
};

export const getExprLevel = (context: LevelContext, expression: Expr): number =>
  getLevelOnly(context, expression, undefined);

export const checkHypLevel = (scope: Scope): number => getHypLevel(scope).level;

export const getContextLevel = (scope: Scope | undefined, hyps: Hyp[]) => {
  let current = scope;
  let maxLevel = 0;
  for (let index = 0; index < hyps.length; index++) {
    const hyp = hyps[index];
    current = adjoin(current, hyp);
    const level = getHypLevel(current).level;
    if (level > maxLevel) maxLevel = level;
  }
  return { scope: current, level: maxLevel };
};
