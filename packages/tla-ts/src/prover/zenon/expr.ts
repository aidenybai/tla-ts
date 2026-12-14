import { TlaZenonError } from "../../errors";
import { combine, createHasher, toInt63, type Int63 } from "./ocaml";

interface ExprData {
  id: number;
  hash: number;
  skeleton: Int63;
  freeVars: string[];
  size: number;
  taus: number;
  metas: Expr[];
}

export interface VarExpr extends ExprData {
  kind: "var";
  symbol: string;
  args: [];
}

interface MetaExpr extends ExprData {
  kind: "meta";
  symbol: "";
  args: [Expr];
}

export interface AppExpr extends ExprData {
  kind: "app";
  symbol: string;
  args: Expr[];
}

export interface NotExpr extends ExprData {
  kind: "not";
  symbol: "";
  args: [Expr];
}

interface BinaryExpr extends ExprData {
  kind: "and" | "or" | "imply" | "equiv";
  symbol: "";
  args: [Expr, Expr];
}

interface ConstantExpr extends ExprData {
  kind: "true" | "false";
  symbol: "";
  args: [];
}

export interface BinderExpr extends ExprData {
  kind: "all" | "ex" | "tau" | "lam";
  symbol: string;
  args: [VarExpr, Expr];
}

export type Expr = VarExpr | MetaExpr | AppExpr | NotExpr | BinaryExpr | ConstantExpr | BinderExpr;

export type ExprKind = Expr["kind"];

export type RelationExpr = AppExpr & { args: [Expr, Expr] };

export type NegatedRelationExpr = NotExpr & { args: [RelationExpr] };

const VAR_PREFIX = "zenon_V";
export const UNIVERSE = "zenon_U";
export const GOAL_NAME = "zenon_G";

const SKELETONS = {
  true: toInt63(0xb063cd7),
  false: toInt63(0xd5ab9f0),
  meta: toInt63(0x33d092c),
  app: toInt63(0x33b9c25),
  not: toInt63(0x7c3e7d2),
  and: toInt63(0xccdc15b),
  or: toInt63(0x49b55b9),
  imply: toInt63(0x7ebfa6f),
  equiv: toInt63(0xb0f18f7),
  all: toInt63(0xfb437ff),
  ex: toInt63(0x0716b52),
  tau: toInt63(0x4ae7fad),
  lam: toInt63(0x24adcb3),
};

const ZERO = toInt63(0);

const makeConstant = (kind: "true" | "false", id: number, skeleton: Int63): ConstantExpr => ({
  id,
  kind,
  symbol: "",
  args: [],
  hash: createHasher().hashIntAndStrings(skeleton.high, skeleton.low, []),
  skeleton,
  freeVars: [],
  size: 1,
  taus: 0,
  metas: [],
});

export const TRUE = makeConstant("true", 0, SKELETONS.true);
export const FALSE = makeConstant("false", 1, SKELETONS.false);

const isBinary = (expression: Expr): expression is BinaryExpr =>
  expression.kind === "and" ||
  expression.kind === "or" ||
  expression.kind === "imply" ||
  expression.kind === "equiv";

const isBinder = (expression: Expr): expression is BinderExpr =>
  expression.kind === "all" ||
  expression.kind === "ex" ||
  expression.kind === "tau" ||
  expression.kind === "lam";

const unionNames = (left: string[], right: string[]) => {
  if (left.length === 0) return right;
  if (right.length === 0) return left;
  const result = right.slice();
  for (let index = 0; index < left.length; index++) {
    const name = left[index];
    if (!result.includes(name)) result.unshift(name);
  }
  return result;
};

const removeName = (name: string, names: string[]) => {
  const index = names.indexOf(name);
  return index === -1 ? names : [...names.slice(0, index), ...names.slice(index + 1)];
};

export const difference = (left: Expr[], right: Expr[]) =>
  left.filter((inner) => !right.includes(inner));

const NO_STRINGS: string[] = [];
const NO_EXPRS: Expr[] = [];
const BINARY_KEYS = { and: -1, or: -2, imply: -3, equiv: -4 };

export const union = (left: Expr[], right: Expr[]) => {
  if (left.length === 0) return right;
  const added = difference(left, right);
  return added.length === 0 ? right : [...added.reverse(), ...right];
};

export const isDisjoint = (left: Expr[], right: Expr[]) =>
  !left.some((inner) => right.includes(inner));

const intersects = (env: Expr[], names: string[]) =>
  names.some((name) => env.some((variable) => variable.symbol === name));

const isSameBinding = (leftEnv: Expr[], left: Expr, rightEnv: Expr[], right: Expr) => {
  const leftIndex = leftEnv.indexOf(left);
  const rightIndex = rightEnv.indexOf(right);
  return leftIndex === -1 ? rightIndex === -1 && left === right : leftIndex === rightIndex;
};

const isEqualInEnv = (leftEnv: Expr[], rightEnv: Expr[], left: Expr, right: Expr): boolean => {
  const isLeftBound = intersects(leftEnv, left.freeVars);
  const isRightBound = intersects(rightEnv, right.freeVars);
  if (!isLeftBound && !isRightBound) return left === right;
  if (!isLeftBound || !isRightBound || left.kind !== right.kind) return false;
  switch (left.kind) {
    case "var":
      return isSameBinding(leftEnv, left, rightEnv, right);
    case "meta":
      return right.kind === "meta" && left.args[0] === right.args[0];
    case "app":
      return (
        right.kind === "app" &&
        left.symbol === right.symbol &&
        left.args.length === right.args.length &&
        left.args.every((inner, index) => isEqualInEnv(leftEnv, rightEnv, inner, right.args[index]))
      );
    case "not":
      return right.kind === "not" && isEqualInEnv(leftEnv, rightEnv, left.args[0], right.args[0]);
    case "and":
    case "or":
    case "imply":
    case "equiv":
      return (
        isBinary(right) &&
        isEqualInEnv(leftEnv, rightEnv, left.args[0], right.args[0]) &&
        isEqualInEnv(leftEnv, rightEnv, left.args[1], right.args[1])
      );
    case "true":
    case "false":
      return true;
    default:
      return (
        isBinder(right) &&
        left.args[1].freeVars.includes(left.args[0].symbol) ===
          right.args[1].freeVars.includes(right.args[0].symbol) &&
        isEqualInEnv(
          [left.args[0], ...leftEnv],
          [right.args[0], ...rightEnv],
          left.args[1],
          right.args[1],
        )
      );
  }
};

const isEqualBody = (leftVar: Expr, rightVar: Expr, left: Expr, right: Expr) => {
  const isLeftBound = left.freeVars.includes(leftVar.symbol);
  const isRightBound = right.freeVars.includes(rightVar.symbol);
  return (
    (!isLeftBound && !isRightBound && left === right) ||
    (isLeftBound && isRightBound && isEqualInEnv([leftVar], [rightVar], left, right))
  );
};

const isSameBinder = (left: BinderExpr, right: BinderExpr) =>
  left.kind === right.kind &&
  left.symbol === right.symbol &&
  (left.args[0] === right.args[0]
    ? left.args[1] === right.args[1]
    : isEqualBody(left.args[0], right.args[0], left.args[1], right.args[1]));

export const isApp = <Symbol extends string>(
  expression: Expr,
  symbol: Symbol,
  arity?: number,
): expression is AppExpr & { symbol: Symbol } =>
  expression.kind === "app" &&
  expression.symbol === symbol &&
  (arity === undefined || expression.args.length === arity);

export const getStringName = (expression: Expr) =>
  isApp(expression, "$string", 1) && expression.args[0].kind === "var"
    ? expression.args[0].symbol
    : undefined;

export const isMeta = (expression: Expr): expression is MetaExpr => expression.kind === "meta";

export const isRelation = (expression: Expr): expression is RelationExpr =>
  expression.kind === "app" && expression.args.length === 2;

export const isNegatedRelation = (expression: Expr): expression is NegatedRelationExpr =>
  expression.kind === "not" && isRelation(expression.args[0]);

export const compareExprs = (left: Expr, right: Expr): number => {
  if (left.hash !== right.hash) return left.hash < right.hash ? -1 : 1;
  if (left === right) return 0;
  if (left.kind !== right.kind) return left.kind < right.kind ? -1 : 1;
  if (left.symbol !== right.symbol) return left.symbol < right.symbol ? -1 : 1;
  if (left.args.length !== right.args.length) return left.args.length - right.args.length;
  for (let index = 0; index < left.args.length; index++) {
    const order = compareExprs(left.args[index], right.args[index]);
    if (order !== 0) return order;
  }
  return 0;
};

const NO_PAIRS: readonly [Expr, Expr][] = [];

const xpreunify = (
  accu: readonly [Expr, Expr][],
  left: Expr,
  right: Expr,
): readonly [Expr, Expr][] | undefined => {
  if (left === right) return accu;
  if (left.kind === "app" && right.kind === "app" && left.symbol === right.symbol) {
    let current: readonly [Expr, Expr][] | undefined = accu;
    for (let index = 0; index < left.args.length && current !== undefined; index++)
      current = xpreunify(current, left.args[index], right.args[index]);
    return current;
  }
  if (left.kind === "meta") return [[left.args[0], right], ...accu];
  if (right.kind === "meta") return [[right.args[0], left], ...accu];
  return undefined;
};

export const preunify = (left: Expr, right: Expr) => xpreunify(NO_PAIRS, left, right) ?? NO_PAIRS;

type Substitution = [Expr, Expr][];

const lookup = (map: Substitution, variable: Expr) => {
  for (let index = 0; index < map.length; index++) {
    if (map[index][0] === variable) return map[index][1];
  }
  return undefined;
};

const isIrrelevant = (names: string[], map: Substitution) => {
  if (names.length === 0 || map.length === 0) return true;
  if (map.length === 1) {
    const target = map[0][0].symbol;
    for (let index = 0; index < names.length; index++) {
      if (names[index] === target) return false;
    }
    return true;
  }
  for (let index = 0; index < names.length; index++) {
    const name = names[index];
    for (let pairIndex = 0; pairIndex < map.length; pairIndex++) {
      if (map[pairIndex][0].symbol === name) return false;
    }
  }
  return true;
};

const hasConflict = (variable: Expr, map: Substitution) => {
  const symbol = variable.symbol;
  for (let index = 0; index < map.length; index++) {
    if (map[index][1].freeVars.includes(symbol)) return true;
  }
  return false;
};

const formatVarName = (index: number) => {
  let remaining = index;
  let letters = "";
  while (remaining > 0) {
    const offset = (remaining - 1) % 26;
    letters += String.fromCharCode(97 + offset);
    remaining = (remaining - 1 - offset) / 26;
  }
  return VAR_PREFIX + letters;
};

export type FrameStep =
  | { kind: "not" }
  | { kind: "app"; symbol: string; args: readonly Expr[]; position: number };

const isPathMatchingExpr = (
  boundVar: VarExpr,
  expression: Expr,
  steps: readonly FrameStep[],
  depth: number,
): boolean => {
  let current = expression;
  for (let index = depth; index < steps.length; index++) {
    const step = steps[index];
    if (step.kind === "not") {
      if (current.kind !== "not") return false;
      current = current.args[0];
    } else {
      if (
        current.kind !== "app" ||
        current.symbol !== step.symbol ||
        current.args.length !== step.args.length
      ) {
        return false;
      }
      for (let argIndex = 0; argIndex < step.args.length; argIndex++) {
        if (argIndex !== step.position && current.args[argIndex] !== step.args[argIndex]) {
          return false;
        }
      }
      current = current.args[step.position];
    }
  }
  return current === boundVar;
};

export const createExpressions = () => {
  const hasher = createHasher();
  const binders = new Map<number, BinderExpr[]>();
  const vars = new Map<string, VarExpr>();
  const negations: (NotExpr | undefined)[] = [];
  const metaExprs: (MetaExpr | undefined)[] = [];
  const interned = new Map<number, Expr[]>();
  const symbolInfo = new Map<string, { id: number; skeleton: Int63 }>();
  let nextId = FALSE.id + 1;
  let createdCount = 0;
  // Zenon's Ext_focal takes the first five fresh names at startup, so the first name Zenon gives out is zenon_Vf.
  let nameIndex = 5;

  const mergeBinder = (candidate: BinderExpr) => {
    const bucket = binders.get(candidate.hash);
    if (bucket !== undefined) {
      for (let index = 0; index < bucket.length; index++) {
        if (isSameBinder(bucket[index], candidate)) return bucket[index];
      }
      bucket.push(candidate);
    } else binders.set(candidate.hash, [candidate]);
    createdCount++;
    return candidate;
  };

  const getSymbolInfo = (symbol: string) => {
    const known = symbolInfo.get(symbol);
    if (known !== undefined) return known;
    const created = { id: symbolInfo.size, skeleton: toInt63(hasher.hashString(symbol)) };
    symbolInfo.set(symbol, created);
    return created;
  };

  const evar = (name: string): VarExpr => {
    const known = vars.get(name);
    if (known !== undefined) return known;
    const result: VarExpr = {
      kind: "var",
      symbol: name,
      args: [],
      id: nextId++,
      hash: hasher.hashIntAndStrings(ZERO.high, ZERO.low, [name]),
      skeleton: ZERO,
      freeVars: [name],
      size: 1,
      taus: 0,
      metas: NO_EXPRS,
    };
    vars.set(name, result);
    createdCount++;
    return result;
  };

  const emeta = (quantified: Expr): MetaExpr => {
    const known = metaExprs[quantified.id];
    if (known !== undefined) return known;
    const skeleton = combine(SKELETONS.meta, quantified.skeleton);
    const result: MetaExpr = {
      kind: "meta",
      symbol: "",
      args: [quantified],
      id: nextId++,
      hash: hasher.hashIntAndStrings(skeleton.high, skeleton.low, NO_STRINGS),
      skeleton,
      freeVars: NO_STRINGS,
      size: 1,
      taus: 0,
      metas: [quantified],
    };
    metaExprs[quantified.id] = result;
    createdCount++;
    return result;
  };

  const eapp = (symbol: string, args: Expr[]): AppExpr => {
    const info = getSymbolInfo(symbol);
    let key = info.id;
    for (let index = 0; index < args.length; index++) {
      key = Math.imul(key, 0x01000193) ^ args[index].id;
    }
    const bucket = interned.get(key);
    if (bucket !== undefined) {
      for (let index = 0; index < bucket.length; index++) {
        const inner = bucket[index];
        if (inner.kind !== "app" || inner.symbol !== symbol || inner.args.length !== args.length) {
          continue;
        }
        let isSame = true;
        for (let argIndex = 0; argIndex < args.length; argIndex++) {
          if (inner.args[argIndex] !== args[argIndex]) {
            isSame = false;
            break;
          }
        }
        if (isSame) return inner;
      }
    }
    let skeleton = info.skeleton;
    let freeVars = NO_STRINGS;
    let size = 1;
    let taus = 0;
    let metas = NO_EXPRS;
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      skeleton = combine(arg.skeleton, skeleton);
      if (arg.freeVars.length > 0) freeVars = unionNames(freeVars, arg.freeVars);
      size += arg.size;
      if (arg.taus > taus) taus = arg.taus;
      if (arg.metas.length > 0) metas = union(arg.metas, metas);
    }
    const finalSkeleton = combine(SKELETONS.app, skeleton);
    const result: AppExpr = {
      kind: "app",
      symbol,
      args,
      id: nextId++,
      hash: hasher.hashIntAndStrings(finalSkeleton.high, finalSkeleton.low, freeVars),
      skeleton: finalSkeleton,
      freeVars,
      size,
      taus,
      metas,
    };
    if (bucket === undefined) interned.set(key, [result]);
    else bucket.push(result);
    createdCount++;
    return result;
  };

  const enot = (operand: Expr): NotExpr => {
    const known = negations[operand.id];
    if (known !== undefined) return known;
    const skeleton = combine(SKELETONS.not, operand.skeleton);
    const result: NotExpr = {
      kind: "not",
      symbol: "",
      args: [operand],
      id: nextId++,
      hash: hasher.hashIntAndStrings(skeleton.high, skeleton.low, operand.freeVars),
      skeleton,
      freeVars: operand.freeVars,
      size: operand.size + 1,
      taus: operand.taus,
      metas: operand.metas,
    };
    negations[operand.id] = result;
    createdCount++;
    return result;
  };

  const binary = (kind: "and" | "or" | "imply" | "equiv", left: Expr, right: Expr): BinaryExpr => {
    const key =
      Math.imul(Math.imul(BINARY_KEYS[kind], 0x01000193) ^ left.id, 0x01000193) ^ right.id;
    const bucket = interned.get(key);
    if (bucket !== undefined) {
      for (let index = 0; index < bucket.length; index++) {
        const inner = bucket[index];
        if (inner.kind === kind && inner.args[0] === left && inner.args[1] === right) return inner;
      }
    }
    const skeleton = combine(SKELETONS[kind], combine(left.skeleton, right.skeleton));
    const freeVars = unionNames(left.freeVars, right.freeVars);
    const result: BinaryExpr = {
      kind,
      symbol: "",
      args: [left, right],
      id: nextId++,
      hash: hasher.hashIntAndStrings(skeleton.high, skeleton.low, freeVars),
      skeleton,
      freeVars,
      size: left.size + right.size + 1,
      taus: Math.max(left.taus, right.taus),
      metas: union(left.metas, right.metas),
    };
    if (bucket === undefined) interned.set(key, [result]);
    else bucket.push(result);
    createdCount++;
    return result;
  };

  const binder = (
    kind: "all" | "ex" | "tau" | "lam",
    variable: VarExpr,
    type: string,
    body: Expr,
  ) => {
    const skeleton = combine(
      SKELETONS[kind],
      combine(toInt63(hasher.hashString(type)), body.skeleton),
    );
    const freeVars = removeName(variable.symbol, body.freeVars);
    return mergeBinder({
      kind,
      symbol: type,
      args: [variable, body],
      id: nextId++,
      hash: hasher.hashIntAndStrings(skeleton.high, skeleton.low, freeVars),
      skeleton,
      freeVars,
      size: kind === "tau" || kind === "lam" ? 1 : body.size + 1,
      taus: kind === "tau" ? body.taus + 1 : body.taus,
      metas: body.metas,
    });
  };

  const rebuild = (expression: AppExpr | NotExpr | BinaryExpr, args: Expr[]): Expr =>
    expression.kind === "app"
      ? eapp(expression.symbol, args)
      : expression.kind === "not"
        ? enot(args[0])
        : binary(expression.kind, args[0], args[1]);

  const reserveVar = () => ++nameIndex;

  const materializeVar = (index: number) => evar(formatVarName(index));

  const newVar = () => evar(formatVarName(++nameIndex));

  const enterBinder = (expression: BinderExpr, map: Substitution): [VarExpr, Substitution] => {
    const variable = expression.args[0];
    const rest = map.filter((pair) => pair[0] !== variable);
    if (!hasConflict(variable, rest)) return [variable, rest];
    const fresh = newVar();
    return [fresh, [[variable, fresh], ...rest]];
  };

  const substitute = (map: Substitution, expression: Expr): Expr => {
    if (isIrrelevant(expression.freeVars, map)) return expression;
    switch (expression.kind) {
      case "var":
        return lookup(map, expression) ?? expression;
      case "meta":
      case "true":
      case "false":
        return expression;
      case "all":
      case "ex":
      case "tau":
      case "lam": {
        const entered = enterBinder(expression, map);
        return binder(
          expression.kind,
          entered[0],
          expression.symbol,
          substitute(entered[1], expression.args[1]),
        );
      }
      default:
        return rebuild(
          expression,
          expression.args.map((inner) => substitute(map, inner)),
        );
    }
  };

  const substituteAll = (map: Substitution, expressions: Expr[]) => {
    const results: Expr[] = [];
    for (const inner of expressions) {
      const result = substituteSecondOrder(map, inner);
      if (result === undefined) return undefined;
      results.push(result);
    }
    return results;
  };

  const substituteSecondOrder = (map: Substitution, expression: Expr): Expr | undefined => {
    switch (expression.kind) {
      case "var":
        return lookup(map, expression) ?? expression;
      case "meta":
      case "true":
      case "false":
        return expression;
      case "app": {
        const actuals = substituteAll(map, expression.args);
        if (actuals === undefined) return undefined;
        const operator = lookup(map, evar(expression.symbol));
        if (operator === undefined) return eapp(expression.symbol, actuals);
        if (operator.kind === "lam" && actuals.length === 1)
          return substitute([[operator.args[0], actuals[0]]], operator.args[1]);
        if (operator.kind === "var") return eapp(operator.symbol, actuals);
        if (operator.kind === "app") return eapp(operator.symbol, [...operator.args, ...actuals]);
        return undefined;
      }
      case "all":
      case "ex":
      case "tau":
      case "lam": {
        const entered = enterBinder(expression, map);
        const body = substituteSecondOrder(entered[1], expression.args[1]);
        return body === undefined
          ? undefined
          : binder(expression.kind, entered[0], expression.symbol, body);
      }
      default: {
        const args = substituteAll(map, expression.args);
        return args === undefined ? undefined : rebuild(expression, args);
      }
    }
  };

  const emptyTypeSkeleton = toInt63(hasher.hashString(""));
  let identityLambda: BinderExpr | undefined;

  const getPathLambda = (steps: readonly FrameStep[], getHole: () => VarExpr): BinderExpr => {
    if (steps.length === 0 && identityLambda !== undefined) return identityLambda;
    let skeleton = ZERO;
    let freeVars = NO_STRINGS;
    for (let index = steps.length - 1; index >= 0; index--) {
      const step = steps[index];
      if (step.kind === "not") {
        skeleton = combine(SKELETONS.not, skeleton);
      } else {
        let appSkeleton = getSymbolInfo(step.symbol).skeleton;
        let appVars = NO_STRINGS;
        for (let argIndex = 0; argIndex < step.args.length; argIndex++) {
          const isHole = argIndex === step.position;
          appSkeleton = combine(isHole ? skeleton : step.args[argIndex].skeleton, appSkeleton);
          const argVars = isHole ? freeVars : step.args[argIndex].freeVars;
          if (argVars.length > 0) appVars = unionNames(appVars, argVars);
          else if (isHole && appVars.length > 1) appVars = appVars.toReversed();
        }
        skeleton = combine(SKELETONS.app, appSkeleton);
        freeVars = appVars;
      }
    }
    const lamSkeleton = combine(SKELETONS.lam, combine(emptyTypeSkeleton, skeleton));
    const hash = hasher.hashIntAndStrings(lamSkeleton.high, lamSkeleton.low, freeVars);
    const bucket = binders.get(hash);
    if (bucket !== undefined) {
      for (let index = 0; index < bucket.length; index++) {
        const existing = bucket[index];
        if (
          existing.kind === "lam" &&
          existing.symbol === "" &&
          isPathMatchingExpr(existing.args[0], existing.args[1], steps, 0)
        ) {
          return existing;
        }
      }
    }
    const hole = getHole();
    let frame: Expr = hole;
    for (let index = steps.length - 1; index >= 0; index--) {
      const step = steps[index];
      if (step.kind === "not") {
        frame = enot(frame);
      } else {
        const args = step.args.slice();
        args[step.position] = frame;
        frame = eapp(step.symbol, args);
      }
    }
    const candidate: BinderExpr = {
      kind: "lam",
      symbol: "",
      args: [hole, frame],
      id: nextId++,
      hash,
      skeleton: lamSkeleton,
      freeVars,
      size: 1,
      taus: frame.taus,
      metas: frame.metas,
    };
    if (bucket === undefined) binders.set(hash, [candidate]);
    else bucket.push(candidate);
    if (steps.length === 0) identityLambda = candidate;
    createdCount++;
    return candidate;
  };

  return {
    evar,
    emeta,
    eapp,
    enot,
    binary,
    binder,
    getPathLambda,
    eand: (left: Expr, right: Expr) => binary("and", left, right),
    eor: (left: Expr, right: Expr) => binary("or", left, right),
    eimply: (left: Expr, right: Expr) => binary("imply", left, right),
    eequiv: (left: Expr, right: Expr) => binary("equiv", left, right),
    eall: (variable: VarExpr, type: string, body: Expr) => binder("all", variable, type, body),
    eex: (variable: VarExpr, type: string, body: Expr) => binder("ex", variable, type, body),
    etau: (variable: VarExpr, type: string, body: Expr) => binder("tau", variable, type, body),
    elam: (variable: VarExpr, type: string, body: Expr) => binder("lam", variable, type, body),
    newVar,
    reserveVar,
    materializeVar,
    substitute,
    substituteSecondOrder,
    apply: (lambda: Expr, argument: Expr) => {
      if (lambda.kind !== "lam") throw new TlaZenonError("Zenon: higher-order application");
      return substitute([[lambda.args[0], argument]], lambda.args[1]);
    },
    getCreatedCount: () => createdCount,
  };
};

export type Expressions = ReturnType<typeof createExpressions>;

export const getStringValue = (expression: Expr) =>
  isApp(expression, "$string", 1) ? expression.args[0] : undefined;
