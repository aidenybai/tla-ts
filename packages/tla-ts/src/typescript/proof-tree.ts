import type ts from "@typescript/typescript6";
import { getPresent } from "../get-present";
import { getMerged, type Carried } from "./proof-loops";
import {
  FALSE,
  LINE_WIDTH,
  TRUE,
  getChoice,
  getConditional,
  pad,
  type Value,
} from "./proof-values";

export type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

export interface Closure {
  node: FunctionNode;
  values: ReadonlyMap<ts.Symbol, Value>;
  functions: ReadonlyMap<ts.Symbol, Closure>;
}

export interface Environment {
  values: Map<ts.Symbol, Value>;
  functions: Map<ts.Symbol, Closure>;
  carried: Map<ts.Symbol, Carried>;
  returned: Value | undefined;
  returnedClosure: Closure | undefined;
}

export type Exit = { kind: "return" } | { kind: "break" | "continue"; label: string | undefined };

export interface Leaf {
  kind: "leaf";
  environment: Environment;
  exit: Exit | undefined;
}

export type Tree = Leaf | { kind: "branch"; condition: Value; whenTrue: Tree; whenFalse: Tree };

export const ANY_SHAPE = "*";

export const isUnder = (shape: string, written: string) => {
  const base = shape.endsWith("*") ? shape.slice(0, -1) : shape;
  return (
    base === "" ||
    base === written ||
    (written.startsWith(base) && /^[.[]/.test(written.slice(base.length)))
  );
};

export const extendShape = (shape: string | undefined, suffix: string) =>
  shape === undefined || shape.endsWith("*") ? shape : `${shape}${suffix}`;

export const getHeldShape = (shapes: readonly (string | undefined)[]) => {
  const held = [...new Set(shapes.filter((shape) => shape !== undefined))];
  if (held.length === 0) return undefined;
  if (held.length > 1) return ANY_SHAPE;
  return held[0].endsWith("*") ? held[0] : `${held[0]}*`;
};

export const leaf = (environment: Environment, exit: Exit | undefined): Tree => ({
  kind: "leaf",
  environment,
  exit,
});

export const hasExit = (tree: Tree): boolean =>
  tree.kind === "leaf"
    ? tree.exit !== undefined
    : hasExit(tree.whenTrue) || hasExit(tree.whenFalse);

export const getLeaves = (tree: Tree): Leaf[] =>
  tree.kind === "leaf" ? [tree] : [...getLeaves(tree.whenTrue), ...getLeaves(tree.whenFalse)];

export const mapLeaves = (tree: Tree, map: (inner: Leaf) => Tree): Tree =>
  tree.kind === "leaf"
    ? map(tree)
    : {
        ...tree,
        whenTrue: mapLeaves(tree.whenTrue, map),
        whenFalse: mapLeaves(tree.whenFalse, map),
      };

export const getCondition = (tree: Tree, isPicked: (inner: Leaf) => boolean): Value =>
  tree.kind === "leaf"
    ? isPicked(tree)
      ? TRUE
      : FALSE
    : getChoice(
        tree.condition,
        getCondition(tree.whenTrue, isPicked),
        getCondition(tree.whenFalse, isPicked),
      );

export const prune = (tree: Tree, isKept: (inner: Leaf) => boolean): Tree | undefined => {
  if (tree.kind === "leaf") return isKept(tree) ? tree : undefined;
  const whenTrue = prune(tree.whenTrue, isKept);
  const whenFalse = prune(tree.whenFalse, isKept);
  if (whenTrue === undefined) return whenFalse;
  if (whenFalse === undefined) return whenTrue;
  return { ...tree, whenTrue, whenFalse };
};

export const isOwnLabel = (label: string | undefined, labels: readonly string[]) =>
  label === undefined || labels.includes(label);

export const copyEnvironment = (environment: Environment): Environment => ({
  values: new Map(environment.values),
  functions: new Map(environment.functions),
  carried: new Map(environment.carried),
  returned: environment.returned,
  returnedClosure: environment.returnedClosure,
});

export const withValue = (
  environment: Environment,
  symbol: ts.Symbol,
  value: Value,
): Environment => ({
  ...environment,
  values: new Map(environment.values).set(symbol, value),
});

export const withFunction = (
  environment: Environment,
  symbol: ts.Symbol,
  closure: Closure,
): Environment => ({
  ...environment,
  functions: new Map(environment.functions).set(symbol, closure),
});

const mergeValues = (
  condition: Value,
  whenTrue: Value | undefined,
  whenFalse: Value | undefined,
) => {
  if (whenTrue === undefined || whenFalse === undefined) return undefined;
  if (whenTrue.text === whenFalse.text) return whenTrue;
  const alias =
    whenTrue.alias === undefined
      ? whenFalse.alias
      : whenFalse.alias === undefined || whenTrue.alias === whenFalse.alias
        ? whenTrue.alias
        : ANY_SHAPE;
  return {
    ...getConditional(condition, whenTrue, whenFalse),
    alias,
    stale: whenTrue.stale ?? whenFalse.stale,
    isFresh: whenTrue.isFresh === true && whenFalse.isFresh === true,
  };
};

const mergeEnvironments = (
  condition: Value,
  whenTrue: Environment,
  whenFalse: Environment,
): Environment => {
  const carried = new Map<ts.Symbol, Carried>();
  for (const symbol of new Set([...whenTrue.carried.keys(), ...whenFalse.carried.keys()])) {
    const left = whenTrue.carried.get(symbol);
    const right = whenFalse.carried.get(symbol);
    const base = getPresent(left ?? right);
    carried.set(symbol, {
      ...base,
      delta: left === right ? base.delta : getMerged(base, condition, left?.delta, right?.delta),
    });
  }
  return {
    values: new Map(
      [...whenTrue.values].flatMap((entry) => {
        const merged = carried.has(entry[0])
          ? undefined
          : mergeValues(condition, entry[1], whenFalse.values.get(entry[0]));
        return merged === undefined ? [] : [[entry[0], merged]];
      }),
    ),
    functions: new Map(
      [...whenTrue.functions].filter((entry) => whenFalse.functions.get(entry[0]) === entry[1]),
    ),
    carried,
    returned: mergeValues(condition, whenTrue.returned, whenFalse.returned),
    returnedClosure:
      whenTrue.returnedClosure === whenFalse.returnedClosure ? whenTrue.returnedClosure : undefined,
  };
};

export const mergeTree = (tree: Tree): Environment =>
  tree.kind === "leaf"
    ? tree.environment
    : mergeEnvironments(tree.condition, mergeTree(tree.whenTrue), mergeTree(tree.whenFalse));

export const mergePicked = (
  tree: Tree,
  isPicked: (inner: Leaf) => boolean,
): Environment | undefined => {
  if (tree.kind === "leaf") return isPicked(tree) ? tree.environment : undefined;
  const whenTrue = mergePicked(tree.whenTrue, isPicked);
  const whenFalse = mergePicked(tree.whenFalse, isPicked);
  if (whenTrue === undefined) return whenFalse;
  if (whenFalse === undefined) return whenTrue;
  return mergeEnvironments(tree.condition, whenTrue, whenFalse);
};

export const runThen = (tree: Tree, rest: (environment: Environment) => Tree) =>
  hasExit(tree)
    ? mapLeaves(tree, (inner) => (inner.exit === undefined ? rest(inner.environment) : inner))
    : rest(mergeTree(tree));

export const runAfter = (tree: Tree, rest: (environment: Environment) => Tree): Tree => {
  const isNormal = (inner: Leaf) => inner.exit === undefined;
  const normal = mergePicked(tree, isNormal);
  const early = prune(tree, (inner) => !isNormal(inner));
  if (normal === undefined) return getPresent(early);
  if (early === undefined) return rest(normal);
  const condition = getCondition(tree, isNormal);
  const stopping = getCondition(tree, (inner) => !isNormal(inner));
  return stopping.text.length < condition.text.length
    ? { kind: "branch", condition: stopping, whenTrue: early, whenFalse: rest(normal) }
    : { kind: "branch", condition, whenTrue: rest(normal), whenFalse: early };
};

export const formatTree = (
  tree: Tree,
  column: number | undefined,
  formatLeaf: (environment: Environment, column: number | undefined) => string[],
): string => {
  if (tree.kind === "leaf") {
    const lines = formatLeaf(tree.environment, column);
    if (lines.length === 1) return lines[0];
    return lines.map((line) => `/\\ ${line}`).join(`\n${pad(column ?? 0)}`);
  }
  const inner = column === undefined ? undefined : column + 7;
  const whenTrue = formatTree(tree.whenTrue, inner, formatLeaf);
  const whenFalse = formatTree(tree.whenFalse, inner, formatLeaf);
  const single = `IF ${tree.condition.text} THEN ${whenTrue} ELSE ${whenFalse}`;
  return column === undefined || (!single.includes("\n") && column + single.length <= LINE_WIDTH)
    ? single
    : `IF ${tree.condition.text}\n${pad(column + 2)}THEN ${whenTrue}\n${pad(column + 2)}ELSE ${whenFalse}`;
};
