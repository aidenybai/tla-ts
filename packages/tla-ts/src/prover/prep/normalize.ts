import { TlapmBugError, TlaProofError, TlaProverError } from "../../errors";
import { expandActionOperators, lambdify } from "../../obligations/action";
import { createAnonymizer } from "../../obligations/anonymize";
import { isEqualExpr, isEqualExprShifted } from "../../obligations/equality";
import {
  getHypLevelInfoFlat,
  LEVEL_FLAG_EXCEPT,
  LEVEL_FLAG_LET,
  levelScanFlags,
  resetLevelScanFlags,
} from "../../obligations/levels";
import {
  placeAt,
  mapChildren,
  mapExceptSpecs,
  mapHyp,
  type Bound,
  type ExceptPoint,
  type Expr,
  type ExprCore,
  type Hyp,
  type LevelInfo,
  type Locus,
  type Sequent,
  type Warn,
} from "../../obligations/expression";
import {
  consSubstitution,
  shift,
  shiftExpr,
  substituteExpr,
  substituteHyp,
  type TableSubstitution,
} from "../../obligations/substitution";
import { implicationToEnabled } from "./enabled-axioms";
import { checkLevelChange } from "./level-comparison";
import { findMethods } from "./methods";
import type { MethodObligation } from "./methods";

const createDefinitionExpander = (isPragmaExpanded: boolean) => {
  let lastKeys: readonly Hyp[] = [];
  const outPos: number[] = [];
  const exprs: (ExprCore | undefined)[] = [];
  const rawExprs: (Expr | undefined)[] = [];
  let lastOutLens: number[] = [];
  let lastHyps: (Hyp | undefined)[] = [];
  let lastIdentities: boolean[] = [];

  return (sequent: Sequent): Sequent => {
    const keys = sequent.context;
    const count = keys.length;
    const shared = Math.min(count, lastKeys.length);
    let kept = 0;
    while (kept < shared && keys[kept] === lastKeys[kept]) kept++;
    lastKeys = [];

    const outLens: number[] = [];
    const hyps: (Hyp | undefined)[] = [];
    const identities: boolean[] = [];
    outLens.length = count;
    hyps.length = count;
    identities.length = count;
    outPos.length = count;
    exprs.length = count;
    rawExprs.length = count;

    const context: Hyp[] = [];
    let outLen = 0;
    let isIdentity = true;

    for (let index = 0; index < kept; index++) {
      outLen = lastOutLens[index];
      isIdentity = lastIdentities[index];
      const hyp = lastHyps[index];
      outLens[index] = outLen;
      identities[index] = isIdentity;
      hyps[index] = hyp;
      if (hyp !== undefined) context.push(hyp);
    }

    const sub: TableSubstitution = {
      kind: "Table",
      inLen: kept,
      outLen,
      outPos,
      exprs,
      rawExprs,
      tailDelta: outLen - kept,
      isIdentity,
    };

    for (let index = kept; index < count; index++) {
      const hyp = keys[index];
      sub.inLen = index;
      sub.outLen = outLen;
      sub.tailDelta = outLen - index;
      sub.isIdentity = isIdentity;
      if (
        hyp.kind === "Defn" &&
        ((isPragmaExpanded && hyp.definition.kind === "Bpragma") ||
          (hyp.definition.kind === "Operator" && hyp.visibility === "Visible"))
      ) {
        outPos[index] = ~outLen;
        rawExprs[index] = hyp.definition.body;
        exprs[index] = undefined;
        isIdentity = false;
        outLens[index] = outLen;
        identities[index] = false;
        hyps[index] = undefined;
      } else {
        const mapped = isIdentity ? hyp : substituteHyp(sub, hyp);
        outPos[index] = outLen;
        rawExprs[index] = undefined;
        exprs[index] = undefined;
        outLen++;
        outLens[index] = outLen;
        identities[index] = isIdentity;
        hyps[index] = mapped;
        context.push(mapped);
      }
    }

    lastKeys = keys;
    lastOutLens = outLens;
    lastHyps = hyps;
    lastIdentities = identities;

    sub.inLen = count;
    sub.outLen = outLen;
    sub.tailDelta = outLen - count;
    sub.isIdentity = isIdentity;
    return { context, active: isIdentity ? sequent.active : substituteExpr(sub, sequent.active) };
  };
};

const expandDefinitionsAndPragmas = createDefinitionExpander(true);

const expandDefinitions = createDefinitionExpander(false);

export const expandDefs = (sequent: Sequent, isPragmaExpanded = true): Sequent =>
  (isPragmaExpanded ? expandDefinitionsAndPragmas : expandDefinitions)(sequent);

type ExceptSpec = Extract<Expr, { kind: "Except" }>["specs"][number];

const isTemporalBuiltin = (builtin: string) =>
  builtin === "BoxTrue" ||
  builtin === "BoxFalse" ||
  builtin === "Diamond" ||
  builtin === "Actplus" ||
  builtin === "Leadsto" ||
  builtin === "Cdot";

let scanHasTemporal = false;
let scanHasExcept = false;

const scanExprList = (items: Expr[]): Expr[] => {
  let out: Expr[] | undefined;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const mapped = scanAndNormalizeLet(item);
    if (mapped !== item) {
      if (out === undefined) out = items.slice();
      out[i] = mapped;
    }
  }
  return out ?? items;
};

const scanBounds = (bounds: Bound[]): Bound[] => {
  let out: Bound[] | undefined;
  for (let i = 0; i < bounds.length; i++) {
    const b = bounds[i];
    if (b.domain.kind !== "Domain") continue;
    const mapped = scanAndNormalizeLet(b.domain.expression);
    if (mapped !== b.domain.expression) {
      if (out === undefined) out = bounds.slice();
      out[i] = { ...b, domain: { kind: "Domain", expression: mapped } };
    }
  }
  return out ?? bounds;
};

const scanAndNormalizeLet = (expression: Expr): Expr => {
  switch (expression.kind) {
    case "Ix":
    case "Internal":
    case "Opaque":
    case "String":
    case "Num":
    case "At":
      return expression;
    case "Apply": {
      const op = expression.operator;
      if (op.kind === "Internal") {
        if (isTemporalBuiltin(op.builtin)) scanHasTemporal = true;
        const args = scanExprList(expression.args);
        return args === expression.args ? expression : { ...expression, args };
      }
      const mappedOp = scanAndNormalizeLet(op);
      const args = scanExprList(expression.args);
      return mappedOp === op && args === expression.args
        ? expression
        : { ...expression, operator: mappedOp, args };
    }
    case "FcnApp": {
      const fn = scanAndNormalizeLet(expression.function);
      const args = scanExprList(expression.args);
      return fn === expression.function && args === expression.args
        ? expression
        : { ...expression, function: fn, args };
    }
    case "List": {
      const items = scanExprList(expression.items);
      return items === expression.items ? expression : { ...expression, items };
    }
    case "SetEnum":
    case "Tuple": {
      const elements = scanExprList(expression.elements);
      return elements === expression.elements ? expression : { ...expression, elements };
    }
    case "Dot":
    case "Parens":
    case "With": {
      const inner = scanAndNormalizeLet(expression.expression);
      return inner === expression.expression ? expression : { ...expression, expression: inner };
    }
    case "Arrow": {
      const domain = scanAndNormalizeLet(expression.domain);
      const range = scanAndNormalizeLet(expression.range);
      return domain === expression.domain && range === expression.range
        ? expression
        : { ...expression, domain, range };
    }
    case "If": {
      const condition = scanAndNormalizeLet(expression.condition);
      const consequent = scanAndNormalizeLet(expression.consequent);
      const alternative = scanAndNormalizeLet(expression.alternative);
      return condition === expression.condition &&
        consequent === expression.consequent &&
        alternative === expression.alternative
        ? expression
        : { ...expression, condition, consequent, alternative };
    }
    case "Quant":
    case "Fcn": {
      const bounds = scanBounds(expression.bounds);
      const body = scanAndNormalizeLet(expression.body);
      return bounds === expression.bounds && body === expression.body
        ? expression
        : { ...expression, bounds, body };
    }
    case "SetSt": {
      const domain = scanAndNormalizeLet(expression.domain);
      const body = scanAndNormalizeLet(expression.body);
      return domain === expression.domain && body === expression.body
        ? expression
        : { ...expression, domain, body };
    }
    case "SetOf": {
      const bounds = scanBounds(expression.bounds);
      const element = scanAndNormalizeLet(expression.element);
      return bounds === expression.bounds && element === expression.element
        ? expression
        : { ...expression, bounds, element };
    }
    case "Lambda":
    case "Tquant": {
      const body = scanAndNormalizeLet(expression.body);
      return body === expression.body ? expression : { ...expression, body };
    }
    case "Tsub":
    case "Fair":
      scanHasTemporal = true;
      return mapChildren(expression, scanAndNormalizeLet);
    case "Except":
      scanHasExcept = true;
      return mapChildren(expression, scanAndNormalizeLet);
    case "Let": {
      const definition = expression.definitions[0];
      if (!definition) return scanAndNormalizeLet(expression.body);
      if (definition.kind !== "Operator" && definition.kind !== "Bpragma") {
        throw new TlaProofError(
          definition.kind === "Instance"
            ? "Found INSTANCE in Expr.Elab.let_normalize, all INSTANCE statements have been replaced with definitions in Module.Elab "
            : "Expr.Elab.let_normalize",
        );
      }
      const operator = scanAndNormalizeLet(definition.body);
      const rest: Expr = { ...expression, definitions: expression.definitions.slice(1) };
      return scanAndNormalizeLet(substituteExpr(consSubstitution(operator, shift(0)), rest));
    }
    case "Sequent": {
      const oldContext = expression.sequent.context;
      let context: Hyp[] | undefined;
      for (let index = 0; index < oldContext.length; index++) {
        const hyp = oldContext[index];
        const savedTemporal = scanHasTemporal;
        const isHidden =
          (hyp.kind === "Fact" || hyp.kind === "Defn") && hyp.visibility === "Hidden";
        const mapped = mapHyp(hyp, scanAndNormalizeLet, "all");
        if (isHidden) scanHasTemporal = savedTemporal;
        if (mapped !== hyp) {
          if (context === undefined) context = oldContext.slice();
          context[index] = mapped;
        }
      }
      const active = scanAndNormalizeLet(expression.sequent.active);
      return context === undefined && active === expression.sequent.active
        ? expression
        : { ...expression, sequent: { context: context ?? oldContext, active } };
    }
    default:
      return mapChildren(expression, scanAndNormalizeLet);
  }
};

const getAccess = (base: Expr, point: ExceptPoint): Expr =>
  point.kind === "Dot"
    ? placeAt({ kind: "Dot", expression: base, field: point.field }, base)
    : placeAt({ kind: "FcnApp", function: base, args: [point.expression] }, base);

const isSameHead = (left: ExceptPoint, right: ExceptPoint) =>
  left.kind === "Dot"
    ? right.kind === "Dot" && left.field === right.field
    : right.kind === "Apply" && isEqualExpr(left.expression, right.expression);

const getRecordField = (record: Expr, point: ExceptPoint) => {
  const name =
    point.kind === "Dot"
      ? point.field
      : point.expression.kind === "String"
        ? point.expression.value
        : undefined;
  return record.kind === "Record" && name !== undefined
    ? record.fields.find((field) => field.name === name)
    : undefined;
};

const normalizeExcept = (expression: Expr): Expr => {
  if (expression.kind !== "Except") return mapChildren(expression, normalizeExcept);
  const except = expression;
  const select = (base: Expr, point: ExceptPoint) =>
    getRecordField(base, point)?.value ?? getAccess(base, point);
  const update = (base: Expr, point: ExceptPoint, value: Expr): Expr => {
    const field = getRecordField(base, point);
    if (base.kind !== "Record" || !field)
      return placeAt(
        { kind: "Except", function: base, specs: [{ trail: [point], value }] },
        except,
      );
    const fields = base.fields.map((entry) =>
      entry.name === field.name ? { name: entry.name, value } : entry,
    );
    return placeAt({ kind: "Record", fields }, base);
  };
  const apply = (base: Expr, specs: ExceptSpec[]): Expr => {
    const first = specs[0];
    if (!first) return base;
    if (first.trail.length === 0) return apply(first.value, specs.slice(1));
    const head = first.trail[0];
    const end = specs.findIndex(
      (spec) => spec.trail.length === 0 || !isSameHead(spec.trail[0], head),
    );
    const count = end === -1 ? specs.length : end;
    const tails = specs
      .slice(0, count)
      .map((spec) => ({ trail: spec.trail.slice(1), value: spec.value }));
    return apply(update(base, head, apply(select(base, head), tails)), specs.slice(count));
  };
  return apply(normalizeExcept(except.function), mapExceptSpecs(except.specs, normalizeExcept));
};

let lastNormKeys: readonly Hyp[] = [];
let lastNormNonTemporal: boolean[] = [];
let lastNormLetHyps: Hyp[] = [];
let lastNormHasExcept: boolean[] = [];
let lastNormExceptHyps: (Hyp | undefined)[] = [];

export const normalizeSequent = (sequent: Sequent): Sequent => {
  const keys = sequent.context;
  const count = keys.length;
  const shared = Math.min(count, lastNormKeys.length);
  let kept = 0;
  while (kept < shared && keys[kept] === lastNormKeys[kept]) kept++;

  const nonTemporals: boolean[] = [];
  const letHyps: Hyp[] = [];
  const hasExcepts: boolean[] = [];
  const exceptHyps: (Hyp | undefined)[] = [];
  nonTemporals.length = count;
  letHyps.length = count;
  hasExcepts.length = count;
  exceptHyps.length = count;

  let isContextNonTemporal = true;
  for (let index = 0; index < kept; index++) {
    isContextNonTemporal = lastNormNonTemporal[index];
    nonTemporals[index] = isContextNonTemporal;
    letHyps[index] = lastNormLetHyps[index];
    hasExcepts[index] = lastNormHasExcept[index];
    exceptHyps[index] = lastNormExceptHyps[index];
  }

  for (let index = kept; index < count; index++) {
    const hyp = keys[index];
    const isHidden = (hyp.kind === "Fact" || hyp.kind === "Defn") && hyp.visibility === "Hidden";
    scanHasTemporal = false;
    scanHasExcept = false;
    const mapped = mapHyp(hyp, scanAndNormalizeLet, "all");
    if (!isHidden && scanHasTemporal) isContextNonTemporal = false;
    nonTemporals[index] = isContextNonTemporal;
    letHyps[index] = mapped;
    hasExcepts[index] = scanHasExcept;
    exceptHyps[index] = undefined;
  }

  scanHasTemporal = false;
  scanHasExcept = false;
  const active = scanAndNormalizeLet(sequent.active);
  const activeHasExcept = scanHasExcept;
  const isAllNonTemporal = isContextNonTemporal && !scanHasTemporal;

  let finalContext = letHyps;
  if (isAllNonTemporal) {
    let copied: Hyp[] | undefined;
    for (let index = 0; index < count; index++) {
      if (!hasExcepts[index]) continue;
      let normalized = exceptHyps[index];
      if (normalized === undefined) {
        normalized = mapHyp(letHyps[index], normalizeExcept, "all");
        exceptHyps[index] = normalized;
      }
      if (normalized !== letHyps[index]) {
        if (copied === undefined) copied = letHyps.slice();
        copied[index] = normalized;
      }
    }
    if (copied !== undefined) finalContext = copied;
  }

  lastNormKeys = keys;
  lastNormNonTemporal = nonTemporals;
  lastNormLetHyps = letHyps;
  lastNormHasExcept = hasExcepts;
  lastNormExceptHyps = exceptHyps;

  return isAllNonTemporal
    ? { context: finalContext, active: activeHasExcept ? normalizeExcept(active) : active }
    : { context: letHyps, active };
};

interface ExpandedOperators {
  isEnabled: boolean;
  isCdot: boolean;
  isAutoUse: boolean;
}

const expandOperators = (
  sequent: Sequent,
  operators: ExpandedOperators,
  onWarning: Warn,
): Sequent => {
  const anonymizer = createAnonymizer(
    () => {
      throw new TlapmBugError();
    },
    () => {
      throw new TlapmBugError();
    },
    () => {},
  );
  const expression: Expr = { kind: "Sequent", sequent };
  const result =
    operators.isEnabled || operators.isCdot
      ? expandActionOperators(anonymizer, onWarning, undefined, expression, operators)
      : lambdify(anonymizer, onWarning, undefined, expression, {
          isEnabled: true,
          isCdot: true,
          isAutoUse: operators.isAutoUse,
        });
  if (result.kind !== "Sequent") throw new TlapmBugError();
  return result.sequent;
};

// Only the first frontend the methods cite, in tlapm's order, transforms the obligation.
const expandEnabledCdot = (
  sequent: Sequent,
  locus: Locus | undefined,
  isEnabledAxiomsSound: boolean | undefined,
  frontends: Set<string>,
  onWarning: Warn,
): Sequent => {
  const isEnabled = frontends.has("expandenabled");
  const isCdot = frontends.has("expandcdot");
  const isAutoUse = frontends.has("autouse");
  const isLambdify = frontends.has("lambdify");
  if (!isEnabled && !isCdot && !isLambdify) {
    if (frontends.has("levelcomparison")) return checkLevelChange(sequent);
    if (!frontends.has("enabledaxioms")) return sequent;
    if (isEnabledAxiomsSound !== undefined)
      onWarning({ text: "expr has ENABLEDaxioms property ===", channel: "stdout" });
    if (isEnabledAxiomsSound === false)
      throw new TlaProverError("ENABLEDaxioms depends on assumptions of level > 1 \n\n");
    // Deviation from tlapm: the provers decide a step on two actions that may prime the same variable.
    return (
      implicationToEnabled(sequent, locus, onWarning) ??
      expandOperators(sequent, { isEnabled: true, isCdot: false, isAutoUse: true }, onWarning)
    );
  }
  return expandOperators(sequent, { isEnabled, isCdot, isAutoUse }, onWarning);
};

export interface DeferredHiddenTable {
  origContext: readonly Hyp[];
  outPos: number[];
  rawExprs: (Expr | undefined)[];
  exprs: (ExprCore | undefined)[];
  outToOrig: Int32Array;
  factTags: Uint8Array;
  isAllNonTemporal: boolean;
}

export const deferredHiddenMap = new WeakMap<Sequent, DeferredHiddenTable>();

let lastOrigLvlKeys: readonly Hyp[] = [];
let lastOrigLvlInfos: LevelInfo[] = [];
let lastOrigLvlHasExcept: Uint8Array = new Uint8Array(0);

const isSameLevelHyp = (a: Hyp, b: Hyp): boolean => {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "Defn":
      return a.definition === (b as typeof a).definition;
    case "Fact":
      return a.expression === (b as typeof a).expression;
    case "Fresh": {
      const bf = b as typeof a;
      return a.level === bf.level && a.shape === bf.shape && a.name === bf.name;
    }
    case "Flex":
      return true;
  }
};

export const getOrigLevelInfos = (
  origContext: readonly Hyp[],
): { infos: LevelInfo[]; hasExcept: Uint8Array } => {
  const count = origContext.length;
  const shared = Math.min(count, lastOrigLvlKeys.length);
  let kept = 0;
  while (kept < shared && isSameLevelHyp(origContext[kept], lastOrigLvlKeys[kept])) kept++;

  const infos: LevelInfo[] = [];
  infos.length = count;
  const hasExcept = new Uint8Array(count);
  for (let i = 0; i < kept; i++) {
    infos[i] = lastOrigLvlInfos[i];
    hasExcept[i] = lastOrigLvlHasExcept[i];
  }
  for (let i = kept; i < count; i++) {
    resetLevelScanFlags();
    const hyp = origContext[i];
    let info = getHypLevelInfoFlat(origContext, infos, i, hyp);
    if ((levelScanFlags & LEVEL_FLAG_LET) !== 0 && hyp.kind === "Defn") {
      const letNormalized = mapHyp(hyp, scanAndNormalizeLet, "all");
      resetLevelScanFlags();
      info = getHypLevelInfoFlat(origContext, infos, i, letNormalized);
    }
    infos[i] = info;
    hasExcept[i] = (levelScanFlags & LEVEL_FLAG_EXCEPT) !== 0 ? 1 : 0;
  }
  lastOrigLvlKeys = origContext;
  lastOrigLvlInfos = infos;
  lastOrigLvlHasExcept = hasExcept;
  return { infos, hasExcept };
};

export const materializeDeferredHyp = (
  table: DeferredHiddenTable,
  outIndex: number,
  hyp: Hyp,
): Hyp => {
  const origIndex = table.outToOrig[outIndex];
  if (origIndex < 0) return hyp;
  let mapped = hyp;
  if (outIndex !== origIndex) {
    const sub: TableSubstitution = {
      kind: "Table",
      inLen: origIndex,
      outLen: outIndex,
      outPos: table.outPos,
      exprs: table.exprs,
      rawExprs: table.rawExprs,
      tailDelta: outIndex - origIndex,
      isIdentity: false,
    };
    mapped = substituteHyp(sub, hyp);
  }
  scanHasExcept = false;
  mapped = mapHyp(mapped, scanAndNormalizeLet, "all");
  if (table.isAllNonTemporal && scanHasExcept) {
    mapped = mapHyp(mapped, normalizeExcept, "all");
  }
  return mapped;
};

// 1-byte structural tag for fast O(1) rejection of deferred Hidden Facts in isTrivial.
// 0 = unknown/fallback (must run isEqualDeferred).
const FACT_TAG_UNKNOWN = 0;
const FACT_TAG_SEQUENT = 1;
const FACT_TAG_LIST = 2;
const FACT_TAG_QUANT = 3;
const FACT_TAG_APPLY_EQ = 4;
const FACT_TAG_APPLY_MEM = 5;
const FACT_TAG_APPLY_NEG = 6;
const FACT_TAG_APPLY_CONJ = 7;
const FACT_TAG_APPLY_DISJ = 8;
const FACT_TAG_APPLY_IMPLIES = 9;
const FACT_TAG_APPLY_EQUIV = 10;
const FACT_TAG_APPLY_INTERNAL_OTHER = 11;
const FACT_TAG_APPLY_NON_INTERNAL = 12;
const FACT_TAG_IX = 13;
const FACT_TAG_INTERNAL = 14;
const FACT_TAG_OTHER = 15;

const getExpandedExprTag = (expr: Expr): number => {
  while (expr.kind === "Parens") expr = expr.expression;
  switch (expr.kind) {
    case "Sequent":
      return FACT_TAG_SEQUENT;
    case "List":
      return FACT_TAG_LIST;
    case "Quant":
      return FACT_TAG_QUANT;
    case "Ix":
      return FACT_TAG_IX;
    case "Internal":
      return FACT_TAG_INTERNAL;
    case "Apply":
      if (expr.operator.kind === "Internal") {
        switch (expr.operator.builtin) {
          case "Eq":
            return FACT_TAG_APPLY_EQ;
          case "Mem":
            return FACT_TAG_APPLY_MEM;
          case "Neg":
            return FACT_TAG_APPLY_NEG;
          case "Conj":
            return FACT_TAG_APPLY_CONJ;
          case "Disj":
            return FACT_TAG_APPLY_DISJ;
          case "Implies":
            return FACT_TAG_APPLY_IMPLIES;
          case "Equiv":
            return FACT_TAG_APPLY_EQUIV;
          default:
            return FACT_TAG_APPLY_INTERNAL_OTHER;
        }
      }
      return FACT_TAG_APPLY_NON_INTERNAL;
    default:
      return FACT_TAG_OTHER;
  }
};

const getRawFactTag = (
  rawExpr: Expr,
  origIdx: number,
  rawExprs: readonly (Expr | undefined)[],
): number => {
  let expr: Expr | undefined = rawExpr;
  let curIndex = origIdx;
  for (;;) {
    while (expr.kind === "Parens") expr = expr.expression;
    if (expr.kind === "Let" || expr.kind === "Except") return FACT_TAG_UNKNOWN;
    if (expr.kind === "Ix") {
      const slot: number = curIndex - expr.index;
      if (slot < 0) return FACT_TAG_IX;
      const next: Expr | undefined = rawExprs[slot];
      if (next === undefined) return FACT_TAG_IX;
      expr = next;
      curIndex = slot;
      continue;
    }
    if (expr.kind === "Apply") {
      if (expr.args.length === 0) return FACT_TAG_UNKNOWN;
      if (expr.operator.kind === "Internal") return getExpandedExprTag(expr);
      if (expr.operator.kind === "Ix") {
        let cur: Expr | undefined = expr.operator;
        let opIdx = curIndex;
        while (cur !== undefined && cur.kind === "Ix") {
          const slot: number = opIdx - cur.index;
          if (slot < 0) return FACT_TAG_APPLY_NON_INTERNAL;
          cur = rawExprs[slot];
          opIdx = slot;
        }
        if (cur === undefined) return FACT_TAG_APPLY_NON_INTERNAL;
        if (cur.kind === "Lambda" && cur.params.length === expr.args.length) {
          let body = cur.body;
          while (body.kind === "Parens") body = body.expression;
          if (body.kind === "Sequent") return FACT_TAG_SEQUENT;
        }
        return FACT_TAG_UNKNOWN;
      }
      return FACT_TAG_UNKNOWN;
    }
    return getExpandedExprTag(expr);
  }
};

let lastFastKeys: readonly Hyp[] = [];
const fastOutPos: number[] = [];
const fastExprs: (ExprCore | undefined)[] = [];
const fastRawExprs: (Expr | undefined)[] = [];
const fastOutLens: number[] = [];
const fastIdentities: boolean[] = [];
const fastHyps: (Hyp | undefined)[] = [];
const fastDeferred: number[] = [];
const fastFactTags: number[] = [];
const fastNonTemporal: boolean[] = [];
const fastHasExcept: number[] = [];
const fastExceptHyps: (Hyp | undefined)[] = [];

const normalizeExpandFast = (sequent: Sequent): Sequent => {
  const keys = sequent.context;
  const count = keys.length;
  const shared = Math.min(count, lastFastKeys.length);
  let kept = 0;
  while (kept < shared && keys[kept] === lastFastKeys[kept]) kept++;
  lastFastKeys = [];

  fastOutPos.length = count;
  fastExprs.length = count;
  fastRawExprs.length = count;
  fastOutLens.length = count;
  fastIdentities.length = count;
  fastHyps.length = count;
  fastDeferred.length = count;
  fastFactTags.length = count;
  fastNonTemporal.length = count;
  fastHasExcept.length = count;
  fastExceptHyps.length = count;

  const context: Hyp[] = [];
  const outToOrigBuf = new Int32Array(count);
  const factTagsBuf = new Uint8Array(count);
  let outLen = 0;
  let isIdentity = true;
  let isContextNonTemporal = true;
  let hasAnyDeferred = false;

  for (let index = 0; index < kept; index++) {
    const hyp = fastHyps[index];
    if (hyp !== undefined) {
      const defFlag = fastDeferred[index];
      context.push(hyp);
      if (defFlag === 1) {
        outToOrigBuf[outLen] = index;
        factTagsBuf[outLen] = fastFactTags[index];
        hasAnyDeferred = true;
      } else if (defFlag === 2) {
        outToOrigBuf[outLen] = -index - 2;
        hasAnyDeferred = true;
      } else {
        outToOrigBuf[outLen] = -1;
      }
      outLen++;
    }
  }
  if (kept > 0) {
    outLen = fastOutLens[kept - 1];
    isIdentity = fastIdentities[kept - 1];
    isContextNonTemporal = fastNonTemporal[kept - 1];
  }

  const sub: TableSubstitution = {
    kind: "Table",
    inLen: kept,
    outLen,
    outPos: fastOutPos,
    exprs: fastExprs,
    rawExprs: fastRawExprs,
    tailDelta: outLen - kept,
    isIdentity,
  };

  for (let index = kept; index < count; index++) {
    const hyp = keys[index];
    sub.inLen = index;
    sub.outLen = outLen;
    sub.tailDelta = outLen - index;
    sub.isIdentity = isIdentity;
    if (
      hyp.kind === "Defn" &&
      (hyp.definition.kind === "Bpragma" ||
        (hyp.definition.kind === "Operator" && hyp.visibility === "Visible"))
    ) {
      fastOutPos[index] = ~outLen;
      fastRawExprs[index] = hyp.definition.body;
      fastExprs[index] = undefined;
      isIdentity = false;
      fastOutLens[index] = outLen;
      fastIdentities[index] = false;
      fastNonTemporal[index] = isContextNonTemporal;
      fastHyps[index] = undefined;
      fastDeferred[index] = 0;
      fastHasExcept[index] = 0;
      fastExceptHyps[index] = undefined;
    } else if (
      (hyp.kind === "Fact" && hyp.visibility === "Hidden") ||
      (hyp.kind === "Defn" && hyp.visibility === "Hidden" && hyp.definition.kind === "Operator")
    ) {
      const fTag = hyp.kind === "Fact" ? getRawFactTag(hyp.expression, index, fastRawExprs) : 0;
      fastOutPos[index] = outLen;
      fastRawExprs[index] = undefined;
      fastExprs[index] = undefined;
      outToOrigBuf[outLen] = index;
      factTagsBuf[outLen] = fTag;
      context.push(hyp);
      outLen++;
      fastOutLens[index] = outLen;
      fastIdentities[index] = isIdentity;
      fastNonTemporal[index] = isContextNonTemporal;
      fastHyps[index] = hyp;
      fastDeferred[index] = 1;
      fastFactTags[index] = fTag;
      fastHasExcept[index] = 0;
      fastExceptHyps[index] = undefined;
      hasAnyDeferred = true;
    } else {
      const expanded = isIdentity ? hyp : substituteHyp(sub, hyp);
      const isHidden =
        (expanded.kind === "Fact" || expanded.kind === "Defn") && expanded.visibility === "Hidden";
      scanHasTemporal = false;
      scanHasExcept = false;
      const mapped = mapHyp(expanded, scanAndNormalizeLet, "all");
      if (!isHidden && scanHasTemporal) isContextNonTemporal = false;
      fastOutPos[index] = outLen;
      fastRawExprs[index] = undefined;
      fastExprs[index] = undefined;
      if (expanded.kind === "Fact" && expanded.visibility === "Hidden") {
        outToOrigBuf[outLen] = -index - 2;
        fastDeferred[index] = 2;
        hasAnyDeferred = true;
      } else {
        outToOrigBuf[outLen] = -1;
        fastDeferred[index] = 0;
      }
      context.push(mapped);
      outLen++;
      fastOutLens[index] = outLen;
      fastIdentities[index] = isIdentity;
      fastNonTemporal[index] = isContextNonTemporal;
      fastHyps[index] = mapped;
      fastHasExcept[index] = scanHasExcept ? 1 : 0;
      fastExceptHyps[index] = undefined;
    }
  }

  sub.inLen = count;
  sub.outLen = outLen;
  sub.tailDelta = outLen - count;
  sub.isIdentity = isIdentity;
  const expandedActive = isIdentity ? sequent.active : substituteExpr(sub, sequent.active);
  scanHasTemporal = false;
  scanHasExcept = false;
  const letActive = scanAndNormalizeLet(expandedActive);
  const activeHasExcept = scanHasExcept;
  const isAllNonTemporal = isContextNonTemporal && !scanHasTemporal;

  let finalContext = context;
  if (isAllNonTemporal) {
    let copied: Hyp[] | undefined;
    let outIdx = 0;
    for (let index = 0; index < count; index++) {
      const h = fastHyps[index];
      if (h === undefined) continue;
      if (fastHasExcept[index] === 1) {
        let normalized = fastExceptHyps[index];
        if (normalized === undefined) {
          normalized = mapHyp(h, normalizeExcept, "all");
          fastExceptHyps[index] = normalized;
        }
        if (normalized !== h) {
          if (copied === undefined) copied = context.slice();
          copied[outIdx] = normalized;
        }
      }
      outIdx++;
    }
    if (copied !== undefined) finalContext = copied;
  }

  lastFastKeys = keys;

  const result: Sequent = {
    context: finalContext,
    active: isAllNonTemporal && activeHasExcept ? normalizeExcept(letActive) : letActive,
  };
  if (hasAnyDeferred) {
    deferredHiddenMap.set(result, {
      origContext: keys,
      outPos: fastOutPos.slice(0, count),
      rawExprs: fastRawExprs.slice(0, count),
      exprs: fastExprs.slice(0, count),
      outToOrig: outToOrigBuf.subarray(0, outLen),
      factTags: factTagsBuf.subarray(0, outLen),
      isAllNonTemporal,
    });
  }
  return result;
};

interface ExpandedObligation extends MethodObligation {
  locus?: Locus;
}

export const normalizeExpand = (
  obligation: ExpandedObligation,
  methods = findMethods(obligation),
  onWarning: Warn = () => {},
  isMaterializingHidden = false,
) => {
  if (methods.frontends.size === 0 && !isMaterializingHidden) {
    return normalizeExpandFast(obligation.sequent);
  }
  return expandEnabledCdot(
    normalizeSequent(expandDefs(obligation.sequent)),
    obligation.locus,
    methods.isEnabledAxiomsSound,
    methods.frontends,
    onWarning,
  );
};

// Tri-state zero-allocation structural comparison of an unexpanded deferred Hidden Fact
// against an already-expanded active goal: 0 = definitely not equal, 1 = equal, -1 = fallback.
const isEqualDeferredList = (
  left: Expr[],
  rawInLen: number,
  deferred: DeferredHiddenTable,
  outIndex: number,
  right: Expr[],
  activeDelta: number,
  depth: number,
): number => {
  const len = left.length;
  if (len !== right.length) return 0;
  let result = 1;
  for (let i = 0; i < len; i++) {
    const r = isEqualDeferred(left[i], rawInLen, deferred, outIndex, right[i], activeDelta, depth);
    if (r === 0) return 0;
    if (r === -1) result = -1;
  }
  return result;
};

const isEqualDeferredBounds = (
  left: Bound[],
  rawInLen: number,
  deferred: DeferredHiddenTable,
  outIndex: number,
  right: Bound[],
  activeDelta: number,
  depth: number,
): number => {
  const len = left.length;
  if (len !== right.length) return 0;
  let result = 1;
  for (let i = 0; i < len; i++) {
    const lb = left[i];
    const rb = right[i];
    if (lb.level !== rb.level || lb.domain.kind !== rb.domain.kind) return 0;
    if (lb.domain.kind === "Domain") {
      if (rb.domain.kind !== "Domain") return 0;
      const r = isEqualDeferred(
        lb.domain.expression,
        rawInLen,
        deferred,
        outIndex,
        rb.domain.expression,
        activeDelta,
        depth,
      );
      if (r === 0) return 0;
      if (r === -1) result = -1;
    }
  }
  return result;
};

const isEqualDeferred = (
  rawExpr: Expr,
  rawInLen: number,
  deferred: DeferredHiddenTable,
  outIndex: number,
  active: Expr,
  activeDelta: number,
  depth: number,
): number => {
  let left = rawExpr;
  while (left.kind === "Parens") left = left.expression;
  let right = active;
  while (right.kind === "Parens") right = right.expression;
  switch (left.kind) {
    case "Let":
      return -1;
    case "Except":
      return right.kind === "Except" ||
        right.kind === "Record" ||
        right.kind === "Dot" ||
        right.kind === "FcnApp"
        ? -1
        : 0;
    case "Ix": {
      if (left.index <= depth) {
        return right.kind === "Ix" && right.index === left.index ? 1 : 0;
      }
      const idx = left.index - depth;
      const slot = rawInLen - idx;
      if (slot < 0) {
        if (right.kind !== "Ix") return 0;
        const rIdx = right.index > depth ? right.index + activeDelta : right.index;
        return rIdx === idx + (outIndex - rawInLen) + depth ? 1 : 0;
      }
      const pos = deferred.outPos[slot];
      if (pos >= 0) {
        if (right.kind !== "Ix") return 0;
        const rIdx = right.index > depth ? right.index + activeDelta : right.index;
        return rIdx === outIndex - pos + depth ? 1 : 0;
      }
      if (depth !== 0) return -1;
      const rawDef = deferred.rawExprs[slot];
      if (rawDef === undefined) return -1;
      return isEqualDeferred(rawDef, slot, deferred, outIndex, right, activeDelta, 0);
    }
    case "Internal":
      return right.kind === "Internal" && left.builtin === right.builtin ? 1 : 0;
    case "Opaque":
      return right.kind === "Opaque" && left.name === right.name ? 1 : 0;
    case "String":
      return right.kind === "String" && left.value === right.value ? 1 : 0;
    case "Num":
      return right.kind === "Num" &&
        left.integer === right.integer &&
        left.fraction === right.fraction
        ? 1
        : 0;
    case "At":
      return right.kind === "At" && left.isExcept === right.isExcept ? 1 : 0;
    case "Apply": {
      const op = left.operator;
      if (left.args.length === 0) return -1;
      if (op.kind === "Internal") {
        if (
          right.kind !== "Apply" ||
          right.operator.kind !== "Internal" ||
          right.operator.builtin !== op.builtin ||
          right.args.length !== left.args.length
        ) {
          return 0;
        }
        return isEqualDeferredList(
          left.args,
          rawInLen,
          deferred,
          outIndex,
          right.args,
          activeDelta,
          depth,
        );
      }
      if (op.kind === "Ix") {
        if (op.index > depth) {
          const slot = rawInLen - (op.index - depth);
          if (slot >= 0 && deferred.outPos[slot] < 0) {
            // Visible Defn application: check if it expands to a Sequent when active isn't Sequent.
            const rawDef = deferred.rawExprs[slot];
            if (
              rawDef !== undefined &&
              rawDef.kind === "Lambda" &&
              rawDef.params.length === left.args.length
            ) {
              let body = rawDef.body;
              while (body.kind === "Parens") body = body.expression;
              if (body.kind === "Sequent" && right.kind !== "Sequent") return 0;
            }
            return -1;
          }
        }
        if (right.kind !== "Apply" || right.args.length !== left.args.length) return 0;
        const rOp = isEqualDeferred(
          op,
          rawInLen,
          deferred,
          outIndex,
          right.operator,
          activeDelta,
          depth,
        );
        if (rOp === 0) return 0;
        const rArgs = isEqualDeferredList(
          left.args,
          rawInLen,
          deferred,
          outIndex,
          right.args,
          activeDelta,
          depth,
        );
        if (rArgs === 0) return 0;
        return rOp === -1 || rArgs === -1 ? -1 : 1;
      }
      return -1;
    }
    case "List":
      if (right.kind !== "List" || left.bullet !== right.bullet) return 0;
      return isEqualDeferredList(
        left.items,
        rawInLen,
        deferred,
        outIndex,
        right.items,
        activeDelta,
        depth,
      );
    case "SetEnum":
    case "Tuple":
      if (right.kind !== left.kind) return 0;
      return isEqualDeferredList(
        left.elements,
        rawInLen,
        deferred,
        outIndex,
        right.elements,
        activeDelta,
        depth,
      );
    case "Product":
      if (right.kind !== "Product") return 0;
      return isEqualDeferredList(
        left.factors,
        rawInLen,
        deferred,
        outIndex,
        right.factors,
        activeDelta,
        depth,
      );
    case "Dot":
      if (right.kind !== "Dot" || left.field !== right.field) return 0;
      return isEqualDeferred(
        left.expression,
        rawInLen,
        deferred,
        outIndex,
        right.expression,
        activeDelta,
        depth,
      );
    case "With":
      if (right.kind !== "With") return 0;
      return isEqualDeferred(
        left.expression,
        rawInLen,
        deferred,
        outIndex,
        right.expression,
        activeDelta,
        depth,
      );
    case "FcnApp": {
      if (right.kind !== "FcnApp" || left.args.length !== right.args.length) return 0;
      const rFn = isEqualDeferred(
        left.function,
        rawInLen,
        deferred,
        outIndex,
        right.function,
        activeDelta,
        depth,
      );
      if (rFn === 0) return 0;
      const rArgs = isEqualDeferredList(
        left.args,
        rawInLen,
        deferred,
        outIndex,
        right.args,
        activeDelta,
        depth,
      );
      if (rArgs === 0) return 0;
      return rFn === -1 || rArgs === -1 ? -1 : 1;
    }
    case "Arrow": {
      if (right.kind !== "Arrow") return 0;
      const rD = isEqualDeferred(
        left.domain,
        rawInLen,
        deferred,
        outIndex,
        right.domain,
        activeDelta,
        depth,
      );
      if (rD === 0) return 0;
      const rR = isEqualDeferred(
        left.range,
        rawInLen,
        deferred,
        outIndex,
        right.range,
        activeDelta,
        depth,
      );
      if (rR === 0) return 0;
      return rD === -1 || rR === -1 ? -1 : 1;
    }
    case "If": {
      if (right.kind !== "If") return 0;
      const r0 = isEqualDeferred(
        left.condition,
        rawInLen,
        deferred,
        outIndex,
        right.condition,
        activeDelta,
        depth,
      );
      if (r0 === 0) return 0;
      const r1 = isEqualDeferred(
        left.consequent,
        rawInLen,
        deferred,
        outIndex,
        right.consequent,
        activeDelta,
        depth,
      );
      if (r1 === 0) return 0;
      const r2 = isEqualDeferred(
        left.alternative,
        rawInLen,
        deferred,
        outIndex,
        right.alternative,
        activeDelta,
        depth,
      );
      if (r2 === 0) return 0;
      return r0 === -1 || r1 === -1 || r2 === -1 ? -1 : 1;
    }
    case "Quant": {
      if (right.kind !== "Quant" || left.quantifier !== right.quantifier) return 0;
      const rB = isEqualDeferredBounds(
        left.bounds,
        rawInLen,
        deferred,
        outIndex,
        right.bounds,
        activeDelta,
        depth,
      );
      if (rB === 0) return 0;
      const rBody = isEqualDeferred(
        left.body,
        rawInLen,
        deferred,
        outIndex,
        right.body,
        activeDelta,
        depth + left.bounds.length,
      );
      if (rBody === 0) return 0;
      return rB === -1 || rBody === -1 ? -1 : 1;
    }
    case "Fcn": {
      if (right.kind !== "Fcn") return 0;
      const rB = isEqualDeferredBounds(
        left.bounds,
        rawInLen,
        deferred,
        outIndex,
        right.bounds,
        activeDelta,
        depth,
      );
      if (rB === 0) return 0;
      const rBody = isEqualDeferred(
        left.body,
        rawInLen,
        deferred,
        outIndex,
        right.body,
        activeDelta,
        depth + left.bounds.length,
      );
      if (rBody === 0) return 0;
      return rB === -1 || rBody === -1 ? -1 : 1;
    }
    case "SetOf": {
      if (right.kind !== "SetOf") return 0;
      const rB = isEqualDeferredBounds(
        left.bounds,
        rawInLen,
        deferred,
        outIndex,
        right.bounds,
        activeDelta,
        depth,
      );
      if (rB === 0) return 0;
      const rEl = isEqualDeferred(
        left.element,
        rawInLen,
        deferred,
        outIndex,
        right.element,
        activeDelta,
        depth + left.bounds.length,
      );
      if (rEl === 0) return 0;
      return rB === -1 || rEl === -1 ? -1 : 1;
    }
    case "SetSt": {
      if (right.kind !== "SetSt") return 0;
      const rD = isEqualDeferred(
        left.domain,
        rawInLen,
        deferred,
        outIndex,
        right.domain,
        activeDelta,
        depth,
      );
      if (rD === 0) return 0;
      const rB = isEqualDeferred(
        left.body,
        rawInLen,
        deferred,
        outIndex,
        right.body,
        activeDelta,
        depth + 1,
      );
      if (rB === 0) return 0;
      return rD === -1 || rB === -1 ? -1 : 1;
    }
    case "Choose": {
      if (right.kind !== "Choose") return 0;
      if ((left.domain === undefined) !== (right.domain === undefined)) return 0;
      let rD = 1;
      if (left.domain !== undefined && right.domain !== undefined) {
        rD = isEqualDeferred(
          left.domain,
          rawInLen,
          deferred,
          outIndex,
          right.domain,
          activeDelta,
          depth,
        );
        if (rD === 0) return 0;
      }
      const rB = isEqualDeferred(
        left.body,
        rawInLen,
        deferred,
        outIndex,
        right.body,
        activeDelta,
        depth + 1,
      );
      if (rB === 0) return 0;
      return rD === -1 || rB === -1 ? -1 : 1;
    }
    case "Lambda":
      if (right.kind !== "Lambda" || left.params.length !== right.params.length) return 0;
      return isEqualDeferred(
        left.body,
        rawInLen,
        deferred,
        outIndex,
        right.body,
        activeDelta,
        depth + left.params.length,
      );
    case "Tquant": {
      if (
        right.kind !== "Tquant" ||
        left.quantifier !== right.quantifier ||
        left.names.length !== right.names.length
      )
        return 0;
      for (let i = 0; i < left.names.length; i++) {
        if (left.names[i] !== right.names[i]) return 0;
      }
      return isEqualDeferred(
        left.body,
        rawInLen,
        deferred,
        outIndex,
        right.body,
        activeDelta,
        depth + left.names.length,
      );
    }
    case "Sub":
    case "Tsub": {
      if (right.kind !== left.kind || left.modal !== right.modal) return 0;
      const rA = isEqualDeferred(
        left.action,
        rawInLen,
        deferred,
        outIndex,
        right.action,
        activeDelta,
        depth,
      );
      if (rA === 0) return 0;
      const rS = isEqualDeferred(
        left.subscript,
        rawInLen,
        deferred,
        outIndex,
        right.subscript,
        activeDelta,
        depth,
      );
      if (rS === 0) return 0;
      return rA === -1 || rS === -1 ? -1 : 1;
    }
    case "Fair": {
      if (right.kind !== "Fair" || left.fairness !== right.fairness) return 0;
      const rS = isEqualDeferred(
        left.subscript,
        rawInLen,
        deferred,
        outIndex,
        right.subscript,
        activeDelta,
        depth,
      );
      if (rS === 0) return 0;
      const rA = isEqualDeferred(
        left.action,
        rawInLen,
        deferred,
        outIndex,
        right.action,
        activeDelta,
        depth,
      );
      if (rA === 0) return 0;
      return rS === -1 || rA === -1 ? -1 : 1;
    }
    case "Sequent": {
      if (right.kind !== "Sequent") return 0;
      const lc = left.sequent.context;
      const rc = right.sequent.context;
      const len = lc.length;
      if (len !== rc.length) return 0;
      // Fast header check before recursing into expressions
      for (let i = 0; i < len; i++) {
        const lh = lc[i];
        const rh = rc[i];
        if (lh.kind !== rh.kind) return 0;
        if (lh.kind === "Fresh" && rh.kind === "Fresh") {
          if (
            lh.level !== rh.level ||
            lh.shape !== rh.shape ||
            (lh.domain === undefined) !== (rh.domain === undefined)
          )
            return 0;
        } else if (lh.kind === "Defn" && rh.kind === "Defn") {
          if (lh.isLocal !== rh.isLocal || lh.definition.kind !== rh.definition.kind) return 0;
        }
      }
      // Check active first (most discriminating!)
      let res = isEqualDeferred(
        left.sequent.active,
        rawInLen,
        deferred,
        outIndex,
        right.sequent.active,
        activeDelta,
        depth + len,
      );
      if (res === 0) return 0;
      for (let i = 0; i < len; i++) {
        const lh = lc[i];
        const rh = rc[i];
        if (lh.kind === "Fact" && rh.kind === "Fact") {
          const r = isEqualDeferred(
            lh.expression,
            rawInLen,
            deferred,
            outIndex,
            rh.expression,
            activeDelta,
            depth + i,
          );
          if (r === 0) return 0;
          if (r === -1) res = -1;
        } else if (lh.kind === "Fresh" && rh.kind === "Fresh") {
          if (lh.domain !== undefined && rh.domain !== undefined) {
            const r = isEqualDeferred(
              lh.domain,
              rawInLen,
              deferred,
              outIndex,
              rh.domain,
              activeDelta,
              depth + i,
            );
            if (r === 0) return 0;
            if (r === -1) res = -1;
          }
        } else if (lh.kind === "Defn" && rh.kind === "Defn") {
          if (
            (lh.definition.kind === "Operator" || lh.definition.kind === "Bpragma") &&
            rh.definition.kind === lh.definition.kind
          ) {
            const r = isEqualDeferred(
              lh.definition.body,
              rawInLen,
              deferred,
              outIndex,
              rh.definition.body,
              activeDelta,
              depth + i,
            );
            if (r === 0) return 0;
            if (r === -1) res = -1;
          } else {
            res = -1;
          }
        }
      }
      return res;
    }
    default:
      return right.kind === left.kind ? -1 : 0;
  }
};

export const isTrivial = (sequent: Sequent) => {
  let active = sequent.active;
  while (active.kind === "Parens") active = active.expression;
  if (active.kind === "Internal" && active.builtin === "TRUE") return true;
  const deferred = deferredHiddenMap.get(sequent);
  const context = sequent.context;
  const count = context.length;
  const activeTag = getExpandedExprTag(active);
  const factTags = deferred?.factTags;
  const outToOrig = deferred?.outToOrig;
  const activeKind = active.kind;
  const activeArgsLen = activeKind === "Apply" ? active.args.length : -1;
  const activeOpKind = activeKind === "Apply" ? active.operator.kind : undefined;
  const activeOpBuiltin =
    activeKind === "Apply" && active.operator.kind === "Internal"
      ? active.operator.builtin
      : undefined;
  const isMemActive =
    activeOpBuiltin === "Mem" &&
    activeArgsLen === 2 &&
    (active as Extract<Expr, { kind: "Apply" }>).args[0].kind === "Ix";
  const memIx = isMemActive
    ? ((active as Extract<Expr, { kind: "Apply" }>).args[0] as Extract<Expr, { kind: "Ix" }>).index
    : -1;
  for (let index = 0; index < count; index++) {
    const hyp = context[index];
    if (hyp.kind === "Fact") {
      if (deferred !== undefined && hyp.visibility === "Hidden" && outToOrig![index] >= 0) {
        const tag = factTags![index];
        if (tag !== 0 && tag !== activeTag) continue;
        const cmp = isEqualDeferred(
          hyp.expression,
          outToOrig![index],
          deferred,
          index,
          active,
          index - count,
          0,
        );
        if (cmp === 0) continue;
        if (cmp === 1) return true;
        const mat = materializeDeferredHyp(deferred, index, hyp);
        if (mat.kind === "Fact") {
          let mExpr = mat.expression;
          while (mExpr.kind === "Parens") mExpr = mExpr.expression;
          if (mExpr.kind === activeKind && isEqualExprShifted(mExpr, active, index - count, 0)) {
            return true;
          }
        }
        continue;
      }
      let hExpr = hyp.expression;
      while (hExpr.kind === "Parens") hExpr = hExpr.expression;
      if (hExpr.kind === activeKind) {
        if (
          activeKind === "Apply" &&
          hExpr.kind === "Apply" &&
          (hExpr.args.length !== activeArgsLen ||
            hExpr.operator.kind !== activeOpKind ||
            (activeOpBuiltin !== undefined &&
              hExpr.operator.kind === "Internal" &&
              hExpr.operator.builtin !== activeOpBuiltin))
        ) {
          continue;
        }
        if (isEqualExprShifted(hExpr, active, index - count, 0)) {
          return true;
        }
      }
      continue;
    }
    if (
      isMemActive &&
      hyp.kind === "Fresh" &&
      hyp.domain !== undefined &&
      memIx === count - index &&
      isEqualExprShifted(
        hyp.domain,
        (active as Extract<Expr, { kind: "Apply" }>).args[1],
        index - count,
        0,
      )
    ) {
      return true;
    }
  }
  return false;
};

const isUnbounded = (bound: Bound) => bound.domain.kind === "NoDomain";

const extractEqualities = (expression: Expr): [Expr[], Expr | undefined] => {
  if (expression.kind === "List" && (expression.bullet === "And" || expression.bullet === "Refs")) {
    const parts = expression.items.map(extractEqualities);
    const equalities = parts.flatMap((part) => part[0]);
    const rest = parts.flatMap((part) => (part[1] ? [part[1]] : []));
    if (rest.length <= 1) return [equalities, rest[0]];
    return [equalities, { ...expression, bullet: "And", items: rest }];
  }
  if (expression.kind === "Apply" && expression.operator.kind === "Internal") {
    const builtin = expression.operator.builtin;
    if (builtin === "Conj" && expression.args.length === 2) {
      const left = extractEqualities(expression.args[0]);
      const right = extractEqualities(expression.args[1]);
      const equalities = [...left[0], ...right[0]];
      if (left[1] && right[1]) return [equalities, { ...expression, args: [left[1], right[1]] }];
      return [equalities, left[1] ?? right[1]];
    }
    if (builtin === "Eq") return [[expression], undefined];
  }
  if (expression.kind === "Internal" && expression.builtin === "TRUE") return [[], undefined];
  if (
    expression.kind === "Quant" &&
    expression.quantifier === "Forall" &&
    expression.bounds.every(isUnbounded)
  ) {
    const extracted = extractEqualities(expression.body);
    const quantify = (inner: Expr, from: Expr) =>
      placeAt(
        { kind: "Quant", quantifier: "Forall", bounds: expression.bounds, body: inner },
        from,
      );
    return [
      extracted[0].map((equality) => quantify(equality, equality)),
      extracted[1] && quantify(extracted[1], expression),
    ];
  }
  return [[], expression];
};

const EMPTY_EXPRS: (ExprCore | undefined)[] = [];

export const flatten = (sequent: Sequent): Sequent => {
  const hyps = sequent.context;
  const count = hyps.length;
  const context: Hyp[] = [];
  const outPos: number[] = [];
  outPos.length = count;
  let outLen = 0;
  let isIdentity = true;
  const sub: TableSubstitution = {
    kind: "Table",
    inLen: 0,
    outLen: 0,
    outPos,
    exprs: EMPTY_EXPRS,
    tailDelta: 0,
    isIdentity: true,
  };
  for (let hypIndex = 0; hypIndex < count; hypIndex++) {
    const hyp = hyps[hypIndex];
    sub.inLen = hypIndex;
    sub.outLen = outLen;
    sub.tailDelta = outLen - hypIndex;
    sub.isIdentity = isIdentity;
    if (hyp.kind !== "Fact" || hyp.visibility !== "Visible") {
      const skipSub =
        isIdentity ||
        (hyp.kind === "Fact" && hyp.visibility === "Hidden") ||
        (hyp.kind === "Defn" && hyp.visibility === "Hidden");
      context.push(skipSub ? hyp : substituteHyp(sub, hyp));
      outPos[hypIndex] = outLen;
      outLen++;
      continue;
    }
    const extracted = extractEqualities(hyp.expression);
    const eqs = extracted[0];
    const rest = extracted[1];
    const factCount = (rest ? 1 : 0) + eqs.length;
    outPos[hypIndex] = outLen;
    if (factCount === 1) {
      const fact = rest ?? eqs[0];
      const mapped = isIdentity ? fact : substituteExpr(sub, fact);
      context.push(mapped === hyp.expression ? hyp : { ...hyp, expression: mapped });
      outLen++;
      continue;
    }
    let idx = 0;
    if (rest) {
      const mapped = isIdentity ? rest : substituteExpr(sub, rest);
      context.push({ ...hyp, expression: mapped });
      idx = 1;
    }
    for (let i = 0; i < eqs.length; i++) {
      const mapped = isIdentity ? eqs[i] : substituteExpr(sub, eqs[i]);
      context.push({ ...hyp, expression: idx === 0 ? mapped : shiftExpr(idx, mapped) });
      idx++;
    }
    outLen += factCount;
    isIdentity = false;
  }
  sub.inLen = count;
  sub.outLen = outLen;
  sub.tailDelta = outLen - count;
  sub.isIdentity = isIdentity;
  return { context, active: isIdentity ? sequent.active : substituteExpr(sub, sequent.active) };
};
