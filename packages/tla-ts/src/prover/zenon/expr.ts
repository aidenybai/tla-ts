import { TlaZenonError } from "../../errors";
import { combine, createHasher, toInt63, type Int63 } from "./ocaml";

interface ExprData {
  id: number;
  ocamlHash: number;
  structHash: number;
  freeVarsMask: number;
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
const OCAML_HASHER = createHasher();

const FNV_PRIME = 0x01000193;

const STRUCT_TAGS = {
  var: 1,
  true: 2,
  false: 3,
  meta: 4,
  not: 5,
  and: 6,
  or: 7,
  imply: 8,
  equiv: 9,
  all: 10,
  ex: 11,
  tau: 12,
  lam: 13,
};

const getStringBitMask = (value: string) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), FNV_PRIME);
  }
  return (1 << (hash & 31)) | (1 << ((hash >>> 5) & 31));
};

const getFreeVarsMask = (names: string[]) => {
  let mask = 0;
  for (let index = 0; index < names.length; index++) {
    mask |= getStringBitMask(names[index]);
  }
  return mask;
};

const getOcamlSkeleton = (expression: Expr): Int63 => {
  switch (expression.kind) {
    case "true":
      return SKELETONS.true;
    case "false":
      return SKELETONS.false;
    case "var":
      return ZERO;
    case "meta":
      return combine(SKELETONS.meta, getOcamlSkeleton(expression.args[0]));
    case "not":
      return combine(SKELETONS.not, getOcamlSkeleton(expression.args[0]));
    case "app": {
      let skeleton = toInt63(OCAML_HASHER.hashString(expression.symbol));
      for (let index = 0; index < expression.args.length; index++) {
        skeleton = combine(getOcamlSkeleton(expression.args[index]), skeleton);
      }
      return combine(SKELETONS.app, skeleton);
    }
    case "and":
    case "or":
    case "imply":
    case "equiv":
      return combine(
        SKELETONS[expression.kind],
        combine(getOcamlSkeleton(expression.args[0]), getOcamlSkeleton(expression.args[1])),
      );
    default:
      return combine(
        SKELETONS[expression.kind],
        combine(
          toInt63(OCAML_HASHER.hashString(expression.symbol)),
          getOcamlSkeleton(expression.args[1]),
        ),
      );
  }
};

const getOcamlHash = (expression: Expr) => {
  if (expression.ocamlHash !== -1) return expression.ocamlHash;
  const skeleton = getOcamlSkeleton(expression);
  const hash = OCAML_HASHER.hashIntAndStrings(skeleton.high, skeleton.low, expression.freeVars);
  expression.ocamlHash = hash;
  return hash;
};

const makeConstant = (
  kind: "true" | "false",
  id: number,
  skeleton: Int63,
  structHash: number,
): ConstantExpr => ({
  id,
  kind,
  symbol: "",
  args: [],
  ocamlHash: OCAML_HASHER.hashIntAndStrings(skeleton.high, skeleton.low, []),
  structHash,
  freeVarsMask: 0,
  freeVars: [],
  size: 1,
  taus: 0,
  metas: [],
});

export const TRUE = makeConstant("true", 0, SKELETONS.true, STRUCT_TAGS.true);
export const FALSE = makeConstant("false", 1, SKELETONS.false, STRUCT_TAGS.false);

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
  if (left.length === 0 || left === right) return right;
  if (right.length === 0) return left;
  if (left.length === 1) {
    const name = left[0];
    return right.includes(name) ? right : [name, ...right];
  }
  let added: string[] | undefined;
  for (let index = 0; index < left.length; index++) {
    const name = left[index];
    if (!right.includes(name)) {
      if (added === undefined) added = [name];
      else added.push(name);
    }
  }
  if (added === undefined) return right;
  if (added.length === 1) return [added[0], ...right];
  return [...added.reverse(), ...right];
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
  const leftHash = getOcamlHash(left);
  const rightHash = getOcamlHash(right);
  if (leftHash !== rightHash) return leftHash < rightHash ? -1 : 1;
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
  const binders = new Map<number, BinderExpr[]>();
  const vars = new Map<string, VarExpr>();
  const negations: (NotExpr | undefined)[] = [];
  const metaExprs: (MetaExpr | undefined)[] = [];
  const binaryInterned = new Map<number, BinaryExpr[]>();
  const symbolIds = new Map<string, number>();
  let appMask = 4095;
  let appKeys = new Int32Array(4096);
  let appValues: (AppExpr | undefined)[] = Array.from({ length: 4096 });
  let appCount = 0;
  let nextId = FALSE.id + 1;
  let createdCount = 0;
  // Zenon's Ext_focal takes the first five fresh names at startup, so the first name Zenon gives out is zenon_Vf.
  let nameIndex = 5;

  const growApps = () => {
    const oldKeys = appKeys;
    const oldValues = appValues;
    const nextSize = oldKeys.length * 2;
    const mask = nextSize - 1;
    const nextKeys = new Int32Array(nextSize);
    const nextValues: (AppExpr | undefined)[] = Array.from({ length: nextSize });
    for (let index = 0; index < oldValues.length; index++) {
      const value = oldValues[index];
      if (value === undefined) continue;
      const key = oldKeys[index];
      let slot = key & mask;
      while (nextValues[slot] !== undefined) slot = (slot + 1) & mask;
      nextKeys[slot] = key;
      nextValues[slot] = value;
    }
    appMask = mask;
    appKeys = nextKeys;
    appValues = nextValues;
  };

  const getSymbolId = (symbol: string) => {
    const known = symbolIds.get(symbol);
    if (known !== undefined) return known;
    const created = symbolIds.size + 16;
    symbolIds.set(symbol, created);
    return created;
  };

  const getBinderBucketKey = (structHash: number, freeVarsMask: number) =>
    Math.imul(structHash, FNV_PRIME) ^ freeVarsMask;

  const mergeBinder = (candidate: BinderExpr) => {
    const bucketKey = getBinderBucketKey(candidate.structHash, candidate.freeVarsMask);
    const bucket = binders.get(bucketKey);
    if (bucket !== undefined) {
      for (let index = 0; index < bucket.length; index++) {
        if (isSameBinder(bucket[index], candidate)) return bucket[index];
      }
      bucket.push(candidate);
    } else binders.set(bucketKey, [candidate]);
    createdCount++;
    return candidate;
  };

  const evar = (name: string): VarExpr => {
    const known = vars.get(name);
    if (known !== undefined) return known;
    const result: VarExpr = {
      kind: "var",
      symbol: name,
      args: [],
      id: nextId++,
      ocamlHash: -1,
      structHash: STRUCT_TAGS.var,
      freeVarsMask: getStringBitMask(name),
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
    const result: MetaExpr = {
      kind: "meta",
      symbol: "",
      args: [quantified],
      id: nextId++,
      ocamlHash: -1,
      structHash: Math.imul(STRUCT_TAGS.meta, FNV_PRIME) ^ quantified.structHash,
      freeVarsMask: 0,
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
    const symbolId = getSymbolId(symbol);
    const length = args.length;
    let key = symbolId;
    if (length === 2) {
      key = Math.imul(Math.imul(key, FNV_PRIME) ^ args[0].id, FNV_PRIME) ^ args[1].id;
    } else if (length === 1) {
      key = Math.imul(key, FNV_PRIME) ^ args[0].id;
    } else {
      for (let index = 0; index < length; index++) {
        key = Math.imul(key, FNV_PRIME) ^ args[index].id;
      }
    }
    const mask = appMask;
    let slot = key & mask;
    for (;;) {
      const inner = appValues[slot];
      if (inner === undefined) break;
      if (appKeys[slot] === key && inner.symbol === symbol && inner.args.length === length) {
        if (length === 2) {
          if (inner.args[0] === args[0] && inner.args[1] === args[1]) return inner;
        } else if (length === 1) {
          if (inner.args[0] === args[0]) return inner;
        } else if (length === 0) {
          return inner;
        } else {
          let isSame = true;
          for (let argIndex = 0; argIndex < length; argIndex++) {
            if (inner.args[argIndex] !== args[argIndex]) {
              isSame = false;
              break;
            }
          }
          if (isSame) return inner;
        }
      }
      slot = (slot + 1) & mask;
    }
    let structHash = symbolId;
    let freeVarsMask = 0;
    let freeVars = NO_STRINGS;
    let size = 1;
    let taus = 0;
    let metas = NO_EXPRS;
    for (let index = 0; index < length; index++) {
      const arg = args[index];
      structHash = Math.imul(structHash, FNV_PRIME) ^ arg.structHash;
      freeVarsMask |= arg.freeVarsMask;
      if (arg.freeVars.length > 0) freeVars = unionNames(freeVars, arg.freeVars);
      size += arg.size;
      if (arg.taus > taus) taus = arg.taus;
      if (arg.metas.length > 0) metas = union(arg.metas, metas);
    }
    const result: AppExpr = {
      kind: "app",
      symbol,
      args,
      id: nextId++,
      ocamlHash: -1,
      structHash,
      freeVarsMask,
      freeVars,
      size,
      taus,
      metas,
    };
    appKeys[slot] = key;
    appValues[slot] = result;
    if (++appCount * 2 > mask) growApps();
    createdCount++;
    return result;
  };

  const enot = (operand: Expr): NotExpr => {
    const known = negations[operand.id];
    if (known !== undefined) return known;
    const result: NotExpr = {
      kind: "not",
      symbol: "",
      args: [operand],
      id: nextId++,
      ocamlHash: -1,
      structHash: Math.imul(STRUCT_TAGS.not, FNV_PRIME) ^ operand.structHash,
      freeVarsMask: operand.freeVarsMask,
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
    const key = Math.imul(Math.imul(BINARY_KEYS[kind], FNV_PRIME) ^ left.id, FNV_PRIME) ^ right.id;
    const bucket = binaryInterned.get(key);
    if (bucket !== undefined) {
      for (let index = 0; index < bucket.length; index++) {
        const inner = bucket[index];
        if (inner.kind === kind && inner.args[0] === left && inner.args[1] === right) return inner;
      }
    }
    const freeVars = unionNames(left.freeVars, right.freeVars);
    const result: BinaryExpr = {
      kind,
      symbol: "",
      args: [left, right],
      id: nextId++,
      ocamlHash: -1,
      structHash:
        Math.imul(Math.imul(STRUCT_TAGS[kind], FNV_PRIME) ^ left.structHash, FNV_PRIME) ^
        right.structHash,
      freeVarsMask: left.freeVarsMask | right.freeVarsMask,
      freeVars,
      size: left.size + right.size + 1,
      taus: Math.max(left.taus, right.taus),
      metas: union(left.metas, right.metas),
    };
    if (bucket === undefined) binaryInterned.set(key, [result]);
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
    const freeVars = removeName(variable.symbol, body.freeVars);
    const freeVarsMask =
      freeVars === body.freeVars ? body.freeVarsMask : getFreeVarsMask(freeVars);
    const structHash =
      Math.imul(Math.imul(STRUCT_TAGS[kind], FNV_PRIME) ^ getSymbolId(type), FNV_PRIME) ^
      body.structHash;
    return mergeBinder({
      kind,
      symbol: type,
      args: [variable, body],
      id: nextId++,
      ocamlHash: -1,
      structHash,
      freeVarsMask,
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

  const emptyTypeId = getSymbolId("");
  const lamTypeHash = Math.imul(STRUCT_TAGS.lam, FNV_PRIME) ^ emptyTypeId;
  let identityLambda: BinderExpr | undefined;

  const getPathLambda = (steps: readonly FrameStep[], getHole: () => VarExpr): BinderExpr => {
    if (steps.length === 0 && identityLambda !== undefined) return identityLambda;
    let bodyStructHash = STRUCT_TAGS.var;
    let freeVarsMask = 0;
    for (let index = steps.length - 1; index >= 0; index--) {
      const step = steps[index];
      if (step.kind === "not") {
        bodyStructHash = Math.imul(STRUCT_TAGS.not, FNV_PRIME) ^ bodyStructHash;
      } else {
        let appStructHash = getSymbolId(step.symbol);
        for (let argIndex = 0; argIndex < step.args.length; argIndex++) {
          if (argIndex === step.position) {
            appStructHash = Math.imul(appStructHash, FNV_PRIME) ^ bodyStructHash;
          } else {
            const arg = step.args[argIndex];
            appStructHash = Math.imul(appStructHash, FNV_PRIME) ^ arg.structHash;
            freeVarsMask |= arg.freeVarsMask;
          }
        }
        bodyStructHash = appStructHash;
      }
    }
    const structHash = Math.imul(lamTypeHash, FNV_PRIME) ^ bodyStructHash;
    const bucketKey = getBinderBucketKey(structHash, freeVarsMask);
    const bucket = binders.get(bucketKey);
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
    const freeVars = removeName(hole.symbol, frame.freeVars);
    const candidate: BinderExpr = {
      kind: "lam",
      symbol: "",
      args: [hole, frame],
      id: nextId++,
      ocamlHash: -1,
      structHash,
      freeVarsMask,
      freeVars,
      size: 1,
      taus: frame.taus,
      metas: frame.metas,
    };
    if (bucket === undefined) binders.set(bucketKey, [candidate]);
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
