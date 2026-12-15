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
  mapAccumulate,
  type Bound,
  type Builtin,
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

const mergeParams = (first: Set<string>, second: Set<string>): Set<string> => {
  if (first.size === 0) return second;
  if (second.size === 0 || first === second) return first;
  const merged = new Set(first);
  for (const name of second) merged.add(name);
  return merged;
};

const combineTwo = (first: LevelInfo, second: LevelInfo): LevelInfo => {
  const level = first.level > second.level ? first.level : second.level;
  if (first.params.size === 0 && second.params.size === 0) return getInfo(level);
  const params = mergeParams(first.params, second.params);
  if (params === first.params && level === first.level && first.weights.length === 0) return first;
  if (params === second.params && level === second.level && second.weights.length === 0) {
    return second;
  }
  return { level, weights: EMPTY_WEIGHTS, params };
};

const combineExprLevels = (scope: Scope | undefined, items: readonly Expr[]): LevelInfo => {
  let level = 0;
  let single: Set<string> | undefined;
  let merged: Set<string> | undefined;
  for (let index = 0; index < items.length; index++) {
    const info = getLevelInfo(scope, items[index]);
    if (info.level > level) level = info.level;
    const params = info.params;
    if (params.size === 0) continue;
    if (merged !== undefined) {
      for (const name of params) merged.add(name);
    } else if (single === undefined) {
      single = params;
    } else if (single !== params) {
      merged = new Set(single);
      for (const name of params) merged.add(name);
    }
  }
  const params = merged ?? single;
  if (params === undefined) return getInfo(level);
  return { level, weights: EMPTY_WEIGHTS, params };
};

const combineFieldLevels = (
  scope: Scope | undefined,
  fields: readonly { value: Expr }[],
): LevelInfo => {
  let level = 0;
  let single: Set<string> | undefined;
  let merged: Set<string> | undefined;
  for (let index = 0; index < fields.length; index++) {
    const info = getLevelInfo(scope, fields[index].value);
    if (info.level > level) level = info.level;
    const params = info.params;
    if (params.size === 0) continue;
    if (merged !== undefined) {
      for (const name of params) merged.add(name);
    } else if (single === undefined) {
      single = params;
    } else if (single !== params) {
      merged = new Set(single);
      for (const name of params) merged.add(name);
    }
  }
  const params = merged ?? single;
  if (params === undefined) return getInfo(level);
  return { level, weights: EMPTY_WEIGHTS, params };
};

const computeHypLevel = (scope: Scope): LevelInfo => {
  const hyp = scope.hyp;
  switch (hyp.kind) {
    case "Flex":
      return getInfo(1);
    case "Fresh":
      return {
        level: LEVEL_NUMBERS[hyp.level],
        weights: getInfo(LEVEL_NUMBERS[hyp.level], hyp.shape).weights,
        params: new Set([hyp.name]),
      };
    case "Defn": {
      const definition = hyp.definition;
      if (definition.kind !== "Operator" && definition.kind !== "Bpragma") {
        throw new TlapmBugError();
      }
      return getLevelInfo(scope.rest, definition.body);
    }
    case "Fact":
      return getLevelInfo(scope.rest, hyp.expression);
  }
};

const getHypLevel = (scope: Scope): LevelInfo => {
  scope.hypLevel ??= computeHypLevel(scope);
  return scope.hypLevel;
};

const getBoundsLevel = (scope: Scope | undefined, bounds: Bound[], body: Expr) => {
  let innerScope = scope;
  let result: LevelInfo | undefined;
  for (let index = 0; index < bounds.length; index++) {
    const bound = bounds[index];
    if (bound.domain.kind === "Domain") {
      const domainInfo = getLevelInfo(scope, bound.domain.expression);
      result = result === undefined ? domainInfo : combineTwo(result, domainInfo);
    }
    innerScope = adjoin(innerScope, getBoundFresh(bound));
  }
  const bodyInfo = getLevelInfo(innerScope, body);
  return result === undefined ? bodyInfo : combineTwo(bodyInfo, result);
};

const applyOperatorExprs = (
  scope: Scope | undefined,
  operator: LevelInfo,
  args: readonly Expr[],
  from: Expr,
): LevelInfo => {
  const weights = operator.weights;
  if (weights.length !== args.length) {
    throw new TlaProofError("Invalid number of arguments", {
      failure: "Expr.Levels: ARITY",
      locus: from.location,
    });
  }
  let level = operator.level;
  let single: Set<string> | undefined = operator.params.size > 0 ? operator.params : undefined;
  let merged: Set<string> | undefined;
  for (let index = 0; index < args.length; index++) {
    const argument = getLevelInfo(scope, args[index]);
    if (!weights[index]) continue;
    if (argument.level > level) level = argument.level;
    const params = argument.params;
    if (params.size === 0) continue;
    if (merged !== undefined) {
      for (const name of params) merged.add(name);
    } else if (single === undefined) {
      single = params;
    } else if (single !== params) {
      merged = new Set(single);
      for (const name of params) merged.add(name);
    }
  }
  const params = merged ?? single;
  if (params === undefined) return getInfo(level);
  return { level, weights: EMPTY_WEIGHTS, params };
};

export const getContextLevel = (scope: Scope | undefined, hyps: Hyp[]) => {
  const [inner, levels] = mapAccumulate(scope, hyps, (current, hyp) => {
    const next = adjoin(current, hyp);
    return [next, getHypLevel(next).level];
  });
  return { scope: inner, level: Math.max(0, ...levels) };
};

export const getLevelInfo = (scope: Scope | undefined, expression: Expr): LevelInfo => {
  switch (expression.kind) {
    case "Ix": {
      const hypScope = getScopeAt(scope, expression.index - 1);
      if (!hypScope) throw new TlapmBugError();
      return getHypLevel(hypScope);
    }
    case "Internal": {
      const entry = BUILTIN_LEVELS[expression.builtin];
      if (!entry) throw new TlapmBugError();
      return getInfo(entry[0], entry[1]);
    }
    case "Opaque":
    case "String":
    case "Num":
      return getInfo(0);
    case "Lambda": {
      const body = getLevelInfo(
        adjoinAll(scope, expression.params.map(getParamFresh)),
        expression.body,
      );
      if (body.params.size === 0) {
        return {
          level: body.level,
          weights: Array.from({ length: expression.params.length }, () => false),
          params: EMPTY_PARAMS,
        };
      }
      const names = new Set(expression.params.map((param) => param.name));
      let remaining: Set<string> | undefined;
      for (const name of body.params) {
        if (!names.has(name)) {
          if (remaining === undefined) remaining = new Set();
          remaining.add(name);
        }
      }
      return {
        level: body.level,
        weights: expression.params.map((param) => body.params.has(param.name)),
        params: remaining ?? EMPTY_PARAMS,
      };
    }
    case "Apply": {
      const operator = expression.operator;
      if (isBuiltinApply(operator, "Prime") && operator.args.length === 1) {
        return getLevelInfo(scope, { ...expression, operator: operator.args[0] });
      }
      if (operator.kind === "Opaque") {
        return applyOperatorExprs(
          scope,
          getInfo(0, expression.args.length),
          expression.args,
          expression,
        );
      }
      if (operator.kind === "Internal" && expression.args.length === 1) {
        const argument = expression.args[0];
        switch (operator.builtin) {
          case "Prime":
          case "StrongPrime":
            if (getLevelInfo(scope, argument).level > 1) throw new TlapmBugError();
            return getInfo(2, 1);
          case "ENABLED": {
            const info = getLevelInfo(scope, argument);
            if (info.level > 2) throw new TlapmBugError();
            return info.params.size === 0
              ? getInfo(1)
              : { level: 1, weights: EMPTY_WEIGHTS, params: info.params };
          }
          case "UNCHANGED": {
            const info = getLevelInfo(scope, argument);
            if (info.level > 1) throw new TlapmBugError();
            return info.params.size === 0
              ? getInfo(2)
              : { level: 2, weights: EMPTY_WEIGHTS, params: info.params };
          }
        }
      }
      if (operator.kind === "Internal" && operator.builtin === "Cdot") {
        for (let index = 0; index < expression.args.length; index++) {
          getLevelInfo(scope, expression.args[index]);
        }
        return getInfo(2);
      }
      if (operator.kind === "Internal" && operator.builtin === "Leadsto") {
        for (let index = 0; index < expression.args.length; index++) {
          getLevelInfo(scope, expression.args[index]);
        }
        return getInfo(3, 2);
      }
      return applyOperatorExprs(
        scope,
        getLevelInfo(scope, operator),
        expression.args,
        expression,
      );
    }
    case "Sequent": {
      const context = getContextLevel(scope, expression.sequent.context);
      return getInfo(
        Math.max(context.level, getLevelInfo(context.scope, expression.sequent.active).level),
      );
    }
    case "With":
    case "Dot":
    case "Parens":
      return getLevelInfo(scope, expression.expression);
    case "Let":
      return getLevelInfo(
        adjoinAll(scope, expression.definitions.map(getLocalDefn)),
        expression.body,
      );
    case "If":
      return combineTwo(
        combineTwo(
          getLevelInfo(scope, expression.condition),
          getLevelInfo(scope, expression.consequent),
        ),
        getLevelInfo(scope, expression.alternative),
      );
    case "List":
      return combineExprLevels(scope, expression.items);
    case "Quant":
    case "Fcn":
      return getBoundsLevel(scope, expression.bounds, expression.body);
    case "SetOf":
      return getBoundsLevel(scope, expression.bounds, expression.element);
    case "Tquant":
      getLevelInfo(
        adjoinAll(
          scope,
          expression.names.map((name) => ({ kind: "Flex", name })),
        ),
        expression.body,
      );
      return getInfo(3);
    case "Choose":
    case "SetSt": {
      const domainLevel = expression.domain && getLevelInfo(scope, expression.domain);
      const hyp = expression.domain
        ? getBoundedFresh(expression.name, expression.domain)
        : getFresh(expression.name, "Constant");
      const bodyLevel = getLevelInfo(adjoin(scope, hyp), expression.body);
      return domainLevel ? combineTwo(bodyLevel, domainLevel) : bodyLevel;
    }
    case "SetEnum":
    case "Tuple":
      return combineExprLevels(scope, expression.elements);
    case "Product":
      return combineExprLevels(scope, expression.factors);
    case "FcnApp": {
      let result = getLevelInfo(scope, expression.function);
      for (let index = 0; index < expression.args.length; index++) {
        result = combineTwo(result, getLevelInfo(scope, expression.args[index]));
      }
      return result;
    }
    case "Arrow":
      return combineTwo(
        getLevelInfo(scope, expression.domain),
        getLevelInfo(scope, expression.range),
      );
    case "Rect":
    case "Record":
      return combineFieldLevels(scope, expression.fields);
    case "Except": {
      let result = getLevelInfo(scope, expression.function);
      for (let specIndex = 0; specIndex < expression.specs.length; specIndex++) {
        const spec = expression.specs[specIndex];
        for (let pointIndex = 0; pointIndex < spec.trail.length; pointIndex++) {
          const point = spec.trail[pointIndex];
          if (point.kind === "Apply") {
            result = combineTwo(result, getLevelInfo(scope, point.expression));
          }
        }
        result = combineTwo(result, getLevelInfo(scope, spec.value));
      }
      return result;
    }
    case "Sub": {
      const combined = combineTwo(
        getLevelInfo(scope, expression.action),
        getLevelInfo(scope, expression.subscript),
      );
      return combined.params.size === 0
        ? getInfo(2)
        : { level: 2, weights: EMPTY_WEIGHTS, params: combined.params };
    }
    case "Tsub":
    case "Fair":
      getLevelInfo(scope, expression.action);
      getLevelInfo(scope, expression.subscript);
      return getInfo(3);
    case "Case": {
      let result = getInfo(0);
      for (let index = 0; index < expression.arms.length; index++) {
        const arm = expression.arms[index];
        result = combineTwo(result, getLevelInfo(scope, arm.condition));
        result = combineTwo(result, getLevelInfo(scope, arm.body));
      }
      if (expression.other) result = combineTwo(result, getLevelInfo(scope, expression.other));
      return result;
    }
    case "Bang":
    case "At":
      throw new TlapmBugError();
  }
};
