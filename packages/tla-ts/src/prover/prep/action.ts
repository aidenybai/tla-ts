import { TlapmBugError } from "../../errors";
import { rewriteUnchanged } from "../../obligations/temporal";
import {
  adjoin,
  adjoinAll,
  applyBuiltin,
  placeAt,
  getBoundedFresh,
  getBoundFresh,
  getFresh,
  getLocalDefn,
  getParamFresh,
  getScopeAt,
  getScopeHyps,
  mapAccumulate,
  mapChildren,
  mapHyp,
  mapScoped,
  type Builtin,
  type Defn,
  type Expr,
  type Hyp,
  type Level,
  type LevelInfo,
  type Scope,
  type Sequent,
  getHyp,
} from "../../obligations/expression";
import { renderDoc } from "../../obligations/format";
import {
  checkHypLevel,
  getExprLevel,
  getExprLevelFlat,
  getHypLevelInfoFlat,
  LEVEL_FLAG_BINDER,
  LEVEL_FLAG_COALESCE,
  LEVEL_FLAG_COMMUTE,
  LEVEL_FLAG_LET_OR_SEQ,
  LEVEL_FLAG_SUB,
  LEVEL_FLAG_UNCHANGED,
  levelScanFlags,
  resetLevelScanFlags,
} from "../../obligations/levels";
import { printExpression } from "../../obligations/printer";
import { getMd5 } from "./md5";
import {
  deferredHiddenMap,
  getOrigLevelInfos,
  materializeDeferredHyp,
  type DeferredHiddenTable,
} from "./normalize";

type Rewrite = (scope: Scope | undefined, expression: Expr) => Expr;

const isBuiltin = (
  expression: Expr,
  builtins: Builtin[],
): expression is Extract<Expr, { kind: "Apply" }> =>
  expression.kind === "Apply" &&
  expression.operator.kind === "Internal" &&
  builtins.includes(expression.operator.builtin);

const expandActionOnly = (expression: Expr): Expr => {
  if (expression.kind === "Sub" || expression.kind === "Tsub") {
    const action = expandActionOnly(expression.action);
    const subscript = expandActionOnly(expression.subscript);
    const unchanged = applyBuiltin("UNCHANGED", [subscript], expression);
    const step =
      expression.modal === "Box"
        ? applyBuiltin("Disj", [action, unchanged], expression)
        : applyBuiltin("Conj", [action, applyBuiltin("Neg", [unchanged], expression)], expression);
    if (expression.kind === "Sub") return step;
    return applyBuiltin(expression.modal === "Box" ? "BoxTrue" : "Diamond", [step], expression);
  }
  return mapChildren(expression, expandActionOnly, "all");
};

const expandActionAndUnchanged = (expression: Expr): Expr => {
  if (expression.kind === "Sub" || expression.kind === "Tsub") {
    const action = expandActionAndUnchanged(expression.action);
    const subscript = expandActionOnly(expression.subscript);
    const unchanged = rewriteUnchanged(subscript);
    const step =
      expression.modal === "Box"
        ? applyBuiltin("Disj", [action, unchanged], expression)
        : applyBuiltin("Conj", [action, applyBuiltin("Neg", [unchanged], expression)], expression);
    if (expression.kind === "Sub") return step;
    return applyBuiltin(expression.modal === "Box" ? "BoxTrue" : "Diamond", [step], expression);
  }
  if (
    expression.kind === "Apply" &&
    expression.operator.kind === "Internal" &&
    expression.operator.builtin === "UNCHANGED" &&
    expression.args.length === 1
  ) {
    return rewriteUnchanged(expandActionOnly(expression.args[0]));
  }
  return mapChildren(expression, expandActionAndUnchanged, "all");
};

const applyModal = (builtin: Builtin, expression: Expr) =>
  applyBuiltin(builtin, [expression], expression);

const commutePrime: Rewrite = (scope, expression) => {
  if (expression.kind === "Ix") {
    const hypScope = getScopeAt(scope, expression.index - 1);
    if (!hypScope) throw new TlapmBugError();
    const hyp = hypScope.hyp;
    if (hyp.kind === "Fresh" && hyp.level === "Constant") return expression;
    if (hyp.kind === "Defn" && hyp.definition.kind === "Operator" && checkHypLevel(hypScope) === 0)
      return expression;
    return applyModal("Prime", expression);
  }
  if (
    isBuiltin(expression, ["ENABLED"]) ||
    expression.kind === "Opaque" ||
    expression.kind === "Sequent" ||
    expression.kind === "Let"
  )
    return applyModal("Prime", expression);
  if (
    isBuiltin(expression, [
      "UNCHANGED",
      "Cdot",
      "Leadsto",
      "Actplus",
      "BoxTrue",
      "BoxFalse",
      "Diamond",
    ]) ||
    expression.kind === "Tquant" ||
    expression.kind === "Sub" ||
    expression.kind === "Tsub" ||
    expression.kind === "Fair"
  )
    throw new TlapmBugError();
  return mapScoped(scope, expression, commutePrime, adjoin);
};

const getModalCommuter = (builtin: "BoxTrue" | "Diamond"): Rewrite => {
  const connective: Builtin = builtin === "BoxTrue" ? "Conj" : "Disj";
  const quantifier = builtin === "BoxTrue" ? "Forall" : "Exists";
  const commute: Rewrite = (scope, expression) => {
    if (getExprLevel(scope, expression) === 0) return expression;
    const isDistributed =
      isBuiltin(expression, [connective]) ||
      ((expression.kind === "Quant" || expression.kind === "Tquant") &&
        expression.quantifier === quantifier);
    return isDistributed
      ? mapScoped(scope, expression, commute, adjoin)
      : applyModal(builtin, expression);
  };
  return commute;
};

const COMMUTERS: Partial<Record<Builtin, Rewrite>> = {
  Prime: commutePrime,
  BoxTrue: getModalCommuter("BoxTrue"),
  Diamond: getModalCommuter("Diamond"),
};

const commuteSymbols: Rewrite = (scope, expression) => {
  switch (expression.kind) {
    case "Ix":
    case "Internal":
    case "Opaque":
    case "String":
    case "Num":
    case "At":
      return expression;
    case "Apply":
      if (expression.operator.kind === "Internal") {
        const commuter = COMMUTERS[expression.operator.builtin];
        if (commuter) {
          if (expression.args.length !== 1) throw new TlapmBugError();
          return commuter(scope, expression.args[0]);
        }
      }
      return mapScoped(scope, expression, commuteSymbols, adjoin, "all");
    default:
      return mapScoped(scope, expression, commuteSymbols, adjoin, "all");
  }
};

export const LEVEL_PREFIXES: Record<Level, string> = {
  Constant: "CONSTANT",
  State: "STATE",
  Action: "ACTION",
  Temporal: "TEMPORAL",
  Unknown: "Unknown",
};

export const LEVEL_NUMBER_PREFIXES = ["CONSTANT", "STATE", "ACTION", "TEMPORAL"];

const getRenamed = (kind: string, name: string) => `${kind}_${name}_`;

const getOriginalLevelFlat = (
  hyps: readonly Hyp[],
  infos: readonly LevelInfo[],
  hypCount: number,
  hyp: Hyp,
  computedLevel: number,
) => {
  if (hyp.kind !== "Defn" || hyp.definition.kind !== "Operator") return undefined;
  const body = hyp.definition.body;
  if (body.kind === "Apply" && body.operator.kind === "Internal" && body.args.length === 1) {
    const b = body.operator.builtin;
    if (b === "Prime" || b === "BoxTrue" || b === "Diamond") {
      const inner = body.args[0];
      if (isBuiltin(inner, ["UNCHANGED"])) {
        const flattenTuple = (x: Expr): Expr[] =>
          x.kind === "Tuple" ? x.elements.flatMap(flattenTuple) : [x];
        const items = flattenTuple(inner.args[0]);
        return getExprLevelFlat(
          hyps,
          infos,
          hypCount,
          items.length === 1 ? items[0] : inner.args[0],
        );
      }
      return getExprLevelFlat(hyps, infos, hypCount, inner);
    }
    if (b === "UNCHANGED") {
      const flattenTuple = (x: Expr): Expr[] =>
        x.kind === "Tuple" ? x.elements.flatMap(flattenTuple) : [x];
      const items = flattenTuple(body.args[0]);
      return getExprLevelFlat(hyps, infos, hypCount, items.length === 1 ? items[0] : body.args[0]);
    }
  }
  return computedLevel;
};

const renameDefn = (scope: Scope | undefined, definition: Defn, level?: number): Defn => {
  if (definition.kind !== "Operator") {
    return definition.kind === "Bpragma"
      ? { ...definition, body: rename(scope, definition.body) }
      : definition;
  }
  const body = rename(scope, definition.body);
  const kind = LEVEL_NUMBER_PREFIXES[level ?? getExprLevel(scope, body)];
  if (kind === undefined) throw new TlapmBugError();
  return { ...definition, name: getRenamed(kind, definition.name), body };
};

const renameSimple = (expression: Expr): Expr => {
  switch (expression.kind) {
    case "Ix":
    case "Internal":
    case "Opaque":
    case "String":
    case "Num":
    case "At":
      return expression;
    case "Lambda": {
      const params = expression.params.map((param) => ({
        ...param,
        name: getRenamed("Unknown", param.name),
      }));
      return { ...expression, params, body: renameSimple(expression.body) };
    }
    case "Tquant":
      return { ...expression, body: renameSimple(expression.body) };
    case "Choose": {
      const domain = expression.domain && renameSimple(expression.domain);
      const name = getRenamed("CONSTANT", expression.name);
      return { ...expression, name, domain, body: renameSimple(expression.body) };
    }
    case "SetSt": {
      const domain = renameSimple(expression.domain);
      const name = getRenamed("CONSTANT", expression.name);
      return { ...expression, name, domain, body: renameSimple(expression.body) };
    }
    case "Quant":
    case "Fcn":
    case "SetOf": {
      const bounds = expression.bounds.map((bound) => ({
        ...bound,
        name: getRenamed(LEVEL_PREFIXES[bound.level], bound.name),
        domain:
          bound.domain.kind === "Domain"
            ? { kind: "Domain" as const, expression: renameSimple(bound.domain.expression) }
            : bound.domain,
      }));
      return expression.kind === "SetOf"
        ? { ...expression, bounds, element: renameSimple(expression.element) }
        : { ...expression, bounds, body: renameSimple(expression.body) };
    }
    default:
      return mapChildren(expression, renameSimple, "all");
  }
};

const renameHypFast = (
  getScope: () => Scope | undefined,
  hyp: Hyp,
  level: number | undefined,
  hasBinder: boolean,
  hasLetOrSeq: boolean,
): Hyp => {
  switch (hyp.kind) {
    case "Fresh":
      return {
        ...hyp,
        name: getRenamed(LEVEL_PREFIXES[hyp.level], hyp.name),
        domain:
          hyp.domain &&
          (hasBinder
            ? hasLetOrSeq
              ? rename(getScope(), hyp.domain)
              : renameSimple(hyp.domain)
            : hyp.domain),
      };
    case "Flex":
      return { ...hyp, name: getRenamed("VARIABLE", hyp.name) };
    case "Defn": {
      const def = hyp.definition;
      if (def.kind !== "Operator") {
        if (def.kind === "Bpragma" && hyp.visibility !== "Hidden" && hasBinder) {
          return {
            ...hyp,
            definition: {
              ...def,
              body: hasLetOrSeq ? rename(getScope(), def.body) : renameSimple(def.body),
            },
          };
        }
        return hyp;
      }
      const kind = LEVEL_NUMBER_PREFIXES[level ?? getExprLevel(getScope(), def.body)];
      if (kind === undefined) throw new TlapmBugError();
      const body =
        hyp.visibility === "Hidden" || !hasBinder
          ? def.body
          : hasLetOrSeq
            ? rename(getScope(), def.body)
            : renameSimple(def.body);
      return { ...hyp, definition: { ...def, name: getRenamed(kind, def.name), body } };
    }
    case "Fact":
      if (hyp.visibility === "Hidden" || !hasBinder) return hyp;
      return {
        ...hyp,
        expression: hasLetOrSeq ? rename(getScope(), hyp.expression) : renameSimple(hyp.expression),
      };
  }
};

const renameSequent = (scope: Scope | undefined, sequent: Sequent): Sequent => {
  const [inner, context] = mapAccumulate(scope, sequent.context, (current, hyp) => {
    const renamed = renameHyp(current, hyp);
    return [adjoin(current, renamed), renamed];
  });
  return { context, active: rename(inner, sequent.active) };
};

const renameHyp = (scope: Scope | undefined, hyp: Hyp, level?: number): Hyp => {
  switch (hyp.kind) {
    case "Fresh":
      return {
        ...hyp,
        name: getRenamed(LEVEL_PREFIXES[hyp.level], hyp.name),
        domain: hyp.domain && rename(scope, hyp.domain),
      };
    case "Flex":
      return { ...hyp, name: getRenamed("VARIABLE", hyp.name) };
    case "Defn":
      return { ...hyp, definition: renameDefn(scope, hyp.definition, level) };
    case "Fact":
      return { ...hyp, expression: rename(scope, hyp.expression) };
  }
};

const rename: Rewrite = (scope, expression) => {
  switch (expression.kind) {
    case "Lambda": {
      const params = expression.params.map((param) => ({
        ...param,
        name: getRenamed("Unknown", param.name),
      }));
      const inner = adjoinAll(scope, params.map(getParamFresh));
      return { ...expression, params, body: rename(inner, expression.body) };
    }
    case "Tquant": {
      const inner = adjoinAll(
        scope,
        expression.names.map((name) => ({ kind: "Flex", name: getRenamed("VARIABLE", name) })),
      );
      return { ...expression, body: rename(inner, expression.body) };
    }
    case "Choose": {
      const domain = expression.domain && rename(scope, expression.domain);
      const name = getRenamed("CONSTANT", expression.name);
      const hyp = domain ? getBoundedFresh(name, domain) : getFresh(name, "Constant");
      return { ...expression, name, domain, body: rename(adjoin(scope, hyp), expression.body) };
    }
    case "SetSt": {
      const domain = rename(scope, expression.domain);
      const name = getRenamed("CONSTANT", expression.name);
      const body = rename(adjoin(scope, getBoundedFresh(name, domain)), expression.body);
      return { ...expression, name, domain, body };
    }
    case "Quant":
    case "Fcn":
    case "SetOf": {
      const bounds = expression.bounds.map((bound) => ({
        ...bound,
        name: getRenamed(LEVEL_PREFIXES[bound.level], bound.name),
        domain:
          bound.domain.kind === "Domain"
            ? { kind: "Domain" as const, expression: rename(scope, bound.domain.expression) }
            : bound.domain,
      }));
      const inner = adjoinAll(scope, bounds.map(getBoundFresh));
      return expression.kind === "SetOf"
        ? { ...expression, bounds, element: rename(inner, expression.element) }
        : { ...expression, bounds, body: rename(inner, expression.body) };
    }
    case "Let": {
      const [inner, definitions] = mapAccumulate(
        scope,
        expression.definitions,
        (current, definition) => {
          const renamed = renameDefn(current, definition);
          return [adjoin(current, getLocalDefn(renamed)), renamed];
        },
      );
      return { ...expression, definitions, body: rename(inner, expression.body) };
    }
    case "Sequent":
      return { ...expression, sequent: renameSequent(scope, expression.sequent) };
    default:
      return mapScoped(scope, expression, rename, adjoin, "all");
  }
};

interface DeferredDefnMeta {
  table: DeferredHiddenTable;
  outIndex: number;
  origHyp: Hyp;
  commutedHyps: Hyp[];
  commutedScopes: (Scope | undefined)[];
  origInfos: LevelInfo[];
}

const deferredDefnMeta = new WeakMap<Defn, DeferredDefnMeta>();
const substitutiveArgs = new WeakMap<Defn, boolean[]>();

const materializeDefnForSubstitutive = (meta: DeferredDefnMeta): Defn => {
  const mat = materializeDeferredHyp(meta.table, meta.outIndex, meta.origHyp);
  if (mat.kind !== "Defn") throw new TlapmBugError();
  const expanded = mapHyp(mat, expandActionAndUnchanged, "all");
  const commuted = mapHyp(
    expanded,
    (inner) =>
      commuteSymbols(
        buildLazyScope(meta.commutedHyps, meta.commutedScopes, meta.origInfos, meta.outIndex),
        inner,
      ),
    "all",
  );
  if (commuted.kind !== "Defn") throw new TlapmBugError();
  return commuted.definition;
};

const getSubstitutiveArgs = (scope: Scope | undefined, definition: Defn): boolean[] => {
  const cached = substitutiveArgs.get(definition);
  if (cached) return cached;
  const meta = deferredDefnMeta.get(definition);
  const actualDef = meta !== undefined ? materializeDefnForSubstitutive(meta) : definition;
  const body = actualDef.kind === "Operator" ? actualDef.body : undefined;
  if (body?.kind !== "Lambda") return [];
  const inner = adjoinAll(scope, body.params.map(getParamFresh));
  const result = body.params.map((_param, index) =>
    isSubstitutive(inner, body.body, index + 1, true),
  );
  substitutiveArgs.set(definition, result);
  return result;
};

const UNARY_MODALS: Builtin[] = [
  "Prime",
  "StrongPrime",
  "BoxTrue",
  "BoxFalse",
  "Diamond",
  "ENABLED",
  "UNCHANGED",
];

const BINARY_MODALS: Builtin[] = ["Leadsto", "Actplus", "Cdot"];

const isSubstitutive = (
  scope: Scope | undefined,
  expression: Expr,
  index: number,
  isInScope: boolean,
): boolean => {
  if (expression.kind === "Ix") return isInScope || expression.index !== index;
  if (expression.kind === "Apply" && expression.operator.kind === "Internal") {
    const builtin = expression.operator.builtin;
    if (
      (UNARY_MODALS.includes(builtin) && expression.args.length === 1) ||
      (BINARY_MODALS.includes(builtin) && expression.args.length === 2)
    ) {
      return expression.args.every((arg) => isSubstitutive(scope, arg, index, false));
    }
  }
  if (expression.kind === "Sub") {
    return [expression.action, expression.subscript].every((inner) =>
      isSubstitutive(scope, inner, index, false),
    );
  }
  if (expression.kind === "Apply" && expression.operator.kind === "Ix") {
    const hypScope = getScopeAt(scope, expression.operator.index - 1);
    const hyp = hypScope?.hyp;
    if (hypScope && hyp?.kind === "Defn" && hyp.definition.kind === "Operator") {
      const args = getSubstitutiveArgs(hypScope.rest, hyp.definition);
      return expression.args.every((arg, position) => {
        const isArgInScope = args[position];
        if (isArgInScope === undefined) throw new TlapmBugError();
        return isSubstitutive(scope, arg, index, isArgInScope);
      });
    }
  }
  let isEverySubstitutive = true;
  mapScoped(
    { scope, index },
    expression,
    (state, inner) => {
      isEverySubstitutive &&= isSubstitutive(state.scope, inner, state.index, isInScope);
      return inner;
    },
    (state, hyp) => ({ scope: adjoin(state.scope, hyp), index: state.index + 1 }),
    "all",
  );
  return isEverySubstitutive;
};

export const getHashName = (hyps: Hyp[], expression: Expr) =>
  `h${getMd5(renderDoc(printExpression(hyps, expression))).slice(0, 5)}`;

const coalesce = (scope: Scope | undefined, expression: Expr): Expr =>
  placeAt({ kind: "Opaque", name: getHashName(getScopeHyps(scope), expression) }, expression);

const coalesceOperator = (
  scope: Scope | undefined,
  name: string,
  substitutive: boolean[],
  from: Expr,
  args: Expr[],
) => {
  const starred = args.map((arg, position) => {
    const isHidden = getExprLevel(scope, arg) === 0 || substitutive[args.length - position - 1];
    return isHidden ? placeAt({ kind: "Opaque", name: "*" }, arg) : arg;
  });
  return coalesce(
    scope,
    placeAt({ kind: "Apply", operator: { kind: "Opaque", name }, args: starred }, from),
  );
};

const MODAL_BUILTINS = new Set<Builtin>([
  "Prime",
  "StrongPrime",
  "BoxTrue",
  "BoxFalse",
  "Diamond",
  "Leadsto",
  "ENABLED",
  "Cdot",
  "UNCHANGED",
]);

const coalesceExprList = (scope: Scope | undefined, items: Expr[]): Expr[] => {
  let out: Expr[] | undefined;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const mapped = coalesceModal(scope, item);
    if (mapped !== item) {
      if (out === undefined) out = items.slice();
      out[i] = mapped;
    }
  }
  return out ?? items;
};

const coalesceModal: Rewrite = (scope, expression) => {
  switch (expression.kind) {
    case "Ix":
    case "Internal":
    case "Opaque":
    case "String":
    case "Num":
    case "At":
      return expression;
    case "Apply":
      break;
    case "List": {
      const items = coalesceExprList(scope, expression.items);
      return items === expression.items ? expression : { ...expression, items };
    }
    case "FcnApp": {
      const fn = coalesceModal(scope, expression.function);
      const args = coalesceExprList(scope, expression.args);
      return fn === expression.function && args === expression.args
        ? expression
        : { ...expression, function: fn, args };
    }
    case "Dot":
    case "Parens":
    case "With": {
      const inner = coalesceModal(scope, expression.expression);
      return inner === expression.expression ? expression : { ...expression, expression: inner };
    }
    case "SetEnum":
    case "Tuple": {
      const elements = coalesceExprList(scope, expression.elements);
      return elements === expression.elements ? expression : { ...expression, elements };
    }
    case "Arrow": {
      const domain = coalesceModal(scope, expression.domain);
      const range = coalesceModal(scope, expression.range);
      return domain === expression.domain && range === expression.range
        ? expression
        : { ...expression, domain, range };
    }
    case "If": {
      const condition = coalesceModal(scope, expression.condition);
      const consequent = coalesceModal(scope, expression.consequent);
      const alternative = coalesceModal(scope, expression.alternative);
      return condition === expression.condition &&
        consequent === expression.consequent &&
        alternative === expression.alternative
        ? expression
        : { ...expression, condition, consequent, alternative };
    }
    default:
      return mapScoped(scope, expression, coalesceModal, adjoin);
  }
  const operator = expression.operator;
  const args = expression.args;
  if (operator.kind === "Internal") {
    const builtin = operator.builtin;
    if (
      (builtin === "Prime" || builtin === "StrongPrime") &&
      args.length === 1 &&
      args[0].kind === "Ix"
    ) {
      const hyp = getHyp(scope, args[0].index);
      if (hyp.kind === "Fresh" || hyp.kind === "Flex") {
        return placeAt({ kind: "Opaque", name: `${hyp.name}#prime` }, expression);
      }
    }
    if (MODAL_BUILTINS.has(builtin)) return coalesce(scope, expression);
    const mappedArgs = coalesceExprList(scope, args);
    return mappedArgs === args ? expression : { ...expression, args: mappedArgs };
  }
  if (operator.kind !== "Ix") return mapScoped(scope, expression, coalesceModal, adjoin);
  const hypScope = getScopeAt(scope, operator.index - 1);
  const hyp = hypScope?.hyp;
  if (!hyp) throw new TlapmBugError();
  const applyCoalesced = (applied: Expr) => {
    const mappedArgs: Expr[] = [];
    mappedArgs.length = args.length;
    for (let i = 0; i < args.length; i++) mappedArgs[i] = coalesceModal(scope, args[i]);
    return placeAt({ kind: "Apply", operator: applied, args: mappedArgs }, expression);
  };
  if (hyp.kind === "Defn" && hyp.definition.kind === "Operator") {
    const substitutive = getSubstitutiveArgs(hypScope.rest, hyp.definition);
    let isKept = true;
    const len = args.length;
    for (let position = 0; position < len; position++) {
      if (!substitutive[len - position - 1] && getExprLevel(scope, args[position]) !== 0) {
        isKept = false;
        break;
      }
    }
    if (isKept) {
      const mappedArgs = coalesceExprList(scope, args);
      return mappedArgs === args ? expression : { ...expression, args: mappedArgs };
    }
    return applyCoalesced(
      coalesceOperator(scope, hyp.definition.name, substitutive, operator, args),
    );
  }
  if (hyp.kind === "Defn" && hyp.definition.kind === "Recursive") return applyCoalesced(operator);
  if (hyp.kind === "Flex") {
    const mappedArgs = coalesceExprList(scope, args);
    return mappedArgs === args ? expression : { ...expression, args: mappedArgs };
  }
  if (hyp.kind === "Fresh") {
    if (hyp.level === "Constant") return applyCoalesced(operator);
    return applyCoalesced(
      coalesceOperator(
        scope,
        hyp.name,
        args.map(() => false),
        operator,
        args,
      ),
    );
  }
  throw new TlapmBugError();
};

const buildLazyScope = (
  hyps: readonly Hyp[],
  cached: (Scope | undefined)[],
  infos: readonly LevelInfo[] | undefined,
  upto: number,
): Scope | undefined => {
  if (upto === 0) return undefined;
  let known = upto - 1;
  while (known >= 0 && cached[known] === undefined) known--;
  let scope = known >= 0 ? cached[known] : undefined;
  for (let i = known + 1; i < upto; i++) {
    scope = adjoin(scope, hyps[i]);
    if (infos !== undefined) scope.hypLevel = infos[i];
    cached[i] = scope;
  }
  return scope;
};

let lastProcKeys: readonly Hyp[] = [];
let lastProcDeferred: DeferredHiddenTable | undefined;
let lastOrigInfos: LevelInfo[] = [];
let lastCommutedHyps: Hyp[] = [];
let lastCommutedScopes: (Scope | undefined)[] = [];
let lastRenamedHyps: Hyp[] = [];
let lastRenamedScopes: (Scope | undefined)[] = [];
let lastCoalescedScopes: (Scope | undefined)[] = [];
let lastFinalHyps: Hyp[] = [];

export const processObligation = (sequent: Sequent): Sequent => {
  const deferred = deferredHiddenMap.get(sequent);
  const origLvl = deferred !== undefined ? getOrigLevelInfos(deferred.origContext) : undefined;
  const keys = sequent.context;
  const count = keys.length;
  const shared = Math.min(count, lastProcKeys.length);
  let kept = 0;
  while (kept < shared && keys[kept] === lastProcKeys[kept]) {
    if (deferred !== undefined || lastProcDeferred !== undefined) {
      const d1 = deferred !== undefined ? deferred.outToOrig[kept] : -1;
      const d2 = lastProcDeferred !== undefined ? lastProcDeferred.outToOrig[kept] : -1;
      if (d1 !== d2) break;
      if (d1 >= 0 && deferred!.isAllNonTemporal !== lastProcDeferred!.isAllNonTemporal) break;
    }
    kept++;
  }

  const origInfos: LevelInfo[] = [];
  const commutedHyps: Hyp[] = [];
  const commutedScopes: (Scope | undefined)[] = [];
  const renamedHyps: Hyp[] = [];
  const renamedScopes: (Scope | undefined)[] = [];
  const coalescedScopes: (Scope | undefined)[] = [];
  const finalHyps: Hyp[] = [];
  origInfos.length = count;
  commutedHyps.length = count;
  commutedScopes.length = count;
  renamedHyps.length = count;
  renamedScopes.length = count;
  coalescedScopes.length = count;
  finalHyps.length = count;

  for (let index = 0; index < kept; index++) {
    origInfos[index] = lastOrigInfos[index];
    commutedHyps[index] = lastCommutedHyps[index];
    commutedScopes[index] = lastCommutedScopes[index];
    renamedHyps[index] = lastRenamedHyps[index];
    renamedScopes[index] = lastRenamedScopes[index];
    coalescedScopes[index] = lastCoalescedScopes[index];
    finalHyps[index] = lastFinalHyps[index];
  }

  for (let index = kept; index < count; index++) {
    const hyp = keys[index];
    const encodedOrig = deferred !== undefined ? deferred.outToOrig[index] : -1;
    if (encodedOrig !== -1 && origLvl !== undefined) {
      if (encodedOrig <= -2) {
        const origIdx = -encodedOrig - 2;
        origInfos[index] = origLvl.infos[origIdx];
        commutedHyps[index] = hyp;
        renamedHyps[index] = hyp;
        finalHyps[index] = hyp;
        continue;
      }
      const origIdx = encodedOrig;
      if (hyp.kind === "Fact") {
        origInfos[index] = origLvl.infos[origIdx];
        commutedHyps[index] = hyp;
        renamedHyps[index] = hyp;
        finalHyps[index] = hyp;
        continue;
      }
      if (
        hyp.kind === "Defn" &&
        hyp.definition.kind === "Operator" &&
        !(deferred!.isAllNonTemporal && origLvl.hasExcept[origIdx] === 1)
      ) {
        const origInfo = origLvl.infos[origIdx];
        origInfos[index] = origInfo;
        commutedHyps[index] = hyp;
        const origLevel = getOriginalLevelFlat(
          deferred!.origContext,
          origLvl.infos,
          origIdx,
          hyp,
          origInfo.level,
        );
        const kind = LEVEL_NUMBER_PREFIXES[origLevel ?? origInfo.level];
        if (kind === undefined) throw new TlapmBugError();
        const renamedDef: Defn = {
          ...hyp.definition,
          name: getRenamed(kind, hyp.definition.name),
        };
        deferredDefnMeta.set(renamedDef, {
          table: deferred!,
          outIndex: index,
          origHyp: hyp,
          commutedHyps,
          commutedScopes,
          origInfos,
        });
        const renamed: Hyp = { ...hyp, definition: renamedDef };
        renamedHyps[index] = renamed;
        finalHyps[index] = renamed;
        continue;
      }
      // Rare Hidden Defn with Except under non-temporal context: materialize eagerly.
      const materialized = materializeDeferredHyp(deferred!, index, hyp);
      resetLevelScanFlags();
      const origInfo = getHypLevelInfoFlat(keys, origInfos, index, materialized);
      origInfos[index] = origInfo;
      commutedHyps[index] = materialized;
      const origLevel = getOriginalLevelFlat(keys, origInfos, index, materialized, origInfo.level);
      const kind = LEVEL_NUMBER_PREFIXES[origLevel ?? origInfo.level];
      if (kind === undefined) throw new TlapmBugError();
      const renamed: Hyp =
        materialized.kind === "Defn" && materialized.definition.kind === "Operator"
          ? {
              ...materialized,
              definition: {
                ...materialized.definition,
                name: getRenamed(kind, materialized.definition.name),
              },
            }
          : materialized;
      renamedHyps[index] = renamed;
      finalHyps[index] = renamed;
      continue;
    }

    resetLevelScanFlags();
    const origInfo = getHypLevelInfoFlat(keys, origInfos, index, hyp);
    origInfos[index] = origInfo;

    if (hyp.kind === "Fact" && hyp.visibility === "Hidden") {
      commutedHyps[index] = hyp;
      renamedHyps[index] = hyp;
      finalHyps[index] = hyp;
      continue;
    }

    if (hyp.kind === "Fresh" && hyp.domain !== undefined) {
      getExprLevelFlat(keys, origInfos, index, hyp.domain);
    }
    const flags = levelScanFlags;

    const needsAction = (flags & (LEVEL_FLAG_SUB | LEVEL_FLAG_UNCHANGED)) !== 0;
    const expanded = needsAction ? mapHyp(hyp, expandActionAndUnchanged, "all") : hyp;

    const needsCommute = needsAction || (flags & LEVEL_FLAG_COMMUTE) !== 0;
    const commuted = needsCommute
      ? mapHyp(
          expanded,
          (inner) =>
            commuteSymbols(buildLazyScope(commutedHyps, commutedScopes, origInfos, index), inner),
          "all",
        )
      : expanded;
    commutedHyps[index] = commuted;

    const hasBinder = needsCommute || (flags & LEVEL_FLAG_BINDER) !== 0;
    const hasLetOrSeq = (flags & LEVEL_FLAG_LET_OR_SEQ) !== 0;
    const renamed = renameHypFast(
      () => buildLazyScope(renamedHyps, renamedScopes, origInfos, index),
      commuted,
      getOriginalLevelFlat(keys, origInfos, index, hyp, origInfo.level),
      hasBinder,
      hasLetOrSeq,
    );
    renamedHyps[index] = renamed;

    const needsCoalesce = needsCommute || (flags & LEVEL_FLAG_COALESCE) !== 0;
    const coalesced = needsCoalesce
      ? mapHyp(
          renamed,
          (inner) =>
            coalesceModal(buildLazyScope(finalHyps, coalescedScopes, origInfos, index), inner),
          "visible",
        )
      : renamed;
    finalHyps[index] = coalesced;
  }

  lastProcKeys = keys;
  lastProcDeferred = deferred;
  lastOrigInfos = origInfos;
  lastCommutedHyps = commutedHyps;
  lastCommutedScopes = commutedScopes;
  lastRenamedHyps = renamedHyps;
  lastRenamedScopes = renamedScopes;
  lastCoalescedScopes = coalescedScopes;
  lastFinalHyps = finalHyps;

  resetLevelScanFlags();
  getExprLevelFlat(keys, origInfos, count, sequent.active);
  const activeFlags = levelScanFlags;

  const activeNeedsAction = (activeFlags & (LEVEL_FLAG_SUB | LEVEL_FLAG_UNCHANGED)) !== 0;
  const activeExpanded = activeNeedsAction
    ? expandActionAndUnchanged(sequent.active)
    : sequent.active;
  const activeNeedsCommute = activeNeedsAction || (activeFlags & LEVEL_FLAG_COMMUTE) !== 0;
  const activeCommuted = activeNeedsCommute
    ? commuteSymbols(buildLazyScope(commutedHyps, commutedScopes, origInfos, count), activeExpanded)
    : activeExpanded;
  const activeHasBinder = activeNeedsCommute || (activeFlags & LEVEL_FLAG_BINDER) !== 0;
  const activeHasLetOrSeq = (activeFlags & LEVEL_FLAG_LET_OR_SEQ) !== 0;
  const activeRenamed = activeHasBinder
    ? activeHasLetOrSeq
      ? rename(buildLazyScope(renamedHyps, renamedScopes, origInfos, count), activeCommuted)
      : renameSimple(activeCommuted)
    : activeCommuted;
  const activeNeedsCoalesce = activeNeedsCommute || (activeFlags & LEVEL_FLAG_COALESCE) !== 0;
  const activeFinal = activeNeedsCoalesce
    ? coalesceModal(buildLazyScope(finalHyps, coalescedScopes, origInfos, count), activeRenamed)
    : activeRenamed;

  return { context: finalHyps, active: activeFinal };
};
