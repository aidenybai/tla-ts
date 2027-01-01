import {
  applyBuiltin,
  placeAt,
  mapChildren,
  mapHyp,
  type Expr,
  type Hyp,
  type Sequent,
} from "../../obligations/expression";
import { compareNames } from "../../obligations/module";
import { createPrinter } from "./context";
import { simplifySets } from "./simplify";
import { layOutCommand } from "./layout";
import { getSymbolSpec, type CollectState, type SymbolSpec } from "./data";
import type { Entry } from "./flatten";
import { declare, getTlaName, TLA_PREFIX } from "./format";
import { getSort } from "./types";
import {
  createBaseEnv,
  createEncoder,
  declareConstant,
  encodeBool,
  getEntries,
  getUniqueName,
  push,
  searchDeclarationType,
  type Binding,
  type Encoder,
  type EncodingSession,
  type Env,
  type Mode,
  type SmtEncoding,
} from "./rewrite";
import { compareAxioms, getAxiomKey, groundAxiom, type Axiom } from "./table";

type RecordExpr = Extract<Expr, { kind: "Record" }>;

const isSameFieldSet = (left: RecordExpr, right: RecordExpr) =>
  left.fields.length === right.fields.length &&
  left.fields.every((field) => right.fields.some((other) => other.name === field.name)) &&
  right.fields.every((field) => left.fields.some((other) => other.name === field.name));

const conjoinRight = (items: Expr[]): Expr =>
  items.length === 1
    ? items[0]
    : applyBuiltin("Conj", [items[0], conjoinRight(items.slice(1))], items[0]);

const decompose = (left: Expr, right: Expr, from: Expr): Expr => {
  if (left.kind !== "Record" || right.kind !== "Record" || !isSameFieldSet(left, right))
    return applyBuiltin("Eq", [left, right], from);
  return conjoinRight(
    left.fields.map((field) =>
      decompose(
        field.value,
        right.fields.find((other) => other.name === field.name)?.value ?? field.value,
        from,
      ),
    ),
  );
};

const isFieldsSorted = (fields: readonly { name: string }[]) => {
  for (let i = 1; i < fields.length; i++) {
    if (compareNames(fields[i - 1].name, fields[i].name) > 0) return false;
  }
  return true;
};

const simplifyRecordEqualities = (expression: Expr): Expr => {
  const inner = mapChildren(expression, simplifyRecordEqualities);
  if (
    inner.kind !== "Apply" ||
    inner.operator.kind !== "Internal" ||
    inner.operator.builtin !== "Eq" ||
    inner.args.length !== 2 ||
    inner.args[0].kind !== "Record" ||
    inner.args[1].kind !== "Record"
  )
    return inner;
  return placeAt(decompose(inner.args[0], inner.args[1], inner), inner);
};

// tlapm doesn't visit the field values, so a record inside a record keeps its written order.
const sortRecordFields = (expression: Expr): Expr =>
  expression.kind === "Record" || expression.kind === "Rect"
    ? isFieldsSorted(expression.fields)
      ? expression
      : {
          ...expression,
          fields: expression.fields.toSorted((left, right) => compareNames(left.name, right.name)),
        }
    : mapChildren(expression, sortRecordFields);

// Fused single-pass simplifyRecordEqualities + sortRecordFields (exact same semantics).
const simplifyAndSortList = (items: Expr[]): Expr[] => {
  let out: Expr[] | undefined;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const mapped = simplifyAndSortRecords(item);
    if (mapped !== item) {
      if (out === undefined) out = items.slice();
      out[i] = mapped;
    }
  }
  return out ?? items;
};

const simplifyAndSortBounds = (bounds: Extract<Expr, { kind: "Quant" }>["bounds"]) => {
  let out: typeof bounds | undefined;
  for (let i = 0; i < bounds.length; i++) {
    const b = bounds[i];
    if (b.domain.kind !== "Domain") continue;
    const mapped = simplifyAndSortRecords(b.domain.expression);
    if (mapped !== b.domain.expression) {
      if (out === undefined) out = bounds.slice();
      out[i] = { ...b, domain: { kind: "Domain", expression: mapped } };
    }
  }
  return out ?? bounds;
};

const simplifyAndSortRecords = (expression: Expr): Expr => {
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
        if (
          op.builtin === "Eq" &&
          expression.args.length === 2 &&
          expression.args[0].kind === "Record" &&
          expression.args[1].kind === "Record"
        ) {
          return sortRecordFields(simplifyRecordEqualities(expression));
        }
        const args = simplifyAndSortList(expression.args);
        return args === expression.args ? expression : { ...expression, args };
      }
      const mappedOp = simplifyAndSortRecords(op);
      const args = simplifyAndSortList(expression.args);
      return mappedOp === op && args === expression.args
        ? expression
        : { ...expression, operator: mappedOp, args };
    }
    case "FcnApp": {
      const fn = simplifyAndSortRecords(expression.function);
      const args = simplifyAndSortList(expression.args);
      return fn === expression.function && args === expression.args
        ? expression
        : { ...expression, function: fn, args };
    }
    case "List": {
      const items = simplifyAndSortList(expression.items);
      return items === expression.items ? expression : { ...expression, items };
    }
    case "SetEnum":
    case "Tuple": {
      const elements = simplifyAndSortList(expression.elements);
      return elements === expression.elements ? expression : { ...expression, elements };
    }
    case "Dot":
    case "Parens":
    case "With": {
      const inner = simplifyAndSortRecords(expression.expression);
      return inner === expression.expression ? expression : { ...expression, expression: inner };
    }
    case "Arrow": {
      const domain = simplifyAndSortRecords(expression.domain);
      const range = simplifyAndSortRecords(expression.range);
      return domain === expression.domain && range === expression.range
        ? expression
        : { ...expression, domain, range };
    }
    case "If": {
      const condition = simplifyAndSortRecords(expression.condition);
      const consequent = simplifyAndSortRecords(expression.consequent);
      const alternative = simplifyAndSortRecords(expression.alternative);
      return condition === expression.condition &&
        consequent === expression.consequent &&
        alternative === expression.alternative
        ? expression
        : { ...expression, condition, consequent, alternative };
    }
    case "Quant":
    case "Fcn": {
      const bounds = simplifyAndSortBounds(expression.bounds);
      const body = simplifyAndSortRecords(expression.body);
      return bounds === expression.bounds && body === expression.body
        ? expression
        : { ...expression, bounds, body };
    }
    case "SetSt": {
      const domain = simplifyAndSortRecords(expression.domain);
      const body = simplifyAndSortRecords(expression.body);
      return domain === expression.domain && body === expression.body
        ? expression
        : { ...expression, domain, body };
    }
    case "SetOf": {
      const bounds = simplifyAndSortBounds(expression.bounds);
      const element = simplifyAndSortRecords(expression.element);
      return bounds === expression.bounds && element === expression.element
        ? expression
        : { ...expression, bounds, element };
    }
    case "Lambda":
    case "Tquant": {
      const body = simplifyAndSortRecords(expression.body);
      return body === expression.body ? expression : { ...expression, body };
    }
    case "Record": {
      const inner = mapChildren(expression, simplifyRecordEqualities);
      if (inner.kind !== "Record" || isFieldsSorted(inner.fields)) return inner;
      return {
        ...inner,
        fields: inner.fields.toSorted((left, right) => compareNames(left.name, right.name)),
      };
    }
    case "Rect": {
      const inner = mapChildren(expression, simplifyRecordEqualities);
      if (inner.kind !== "Rect" || isFieldsSorted(inner.fields)) return inner;
      return {
        ...inner,
        fields: inner.fields.toSorted((left, right) => compareNames(left.name, right.name)),
      };
    }
    default:
      return mapChildren(expression, simplifyAndSortRecords);
  }
};

const collectSymbols = (entries: Entry[], encoder: Encoder, isCompact: boolean) => {
  const state: CollectState = {
    encoding: encoder.encoding,
    isCompact,
    recordFields: encoder.recordFields,
    setTypes: encoder.setTypes,
    strings: [],
    stringSymbols: [],
    integers: [],
    integerSymbols: [],
    isFunConstr: false,
    isFunSet: false,
    isExcept: false,
    tuples: [],
    records: [],
    anonymous: encoder.anonymous,
  };
  const symbols = new Map<string, SymbolSpec>();
  const axioms = new Map<string, Axiom>();
  const work: string[] = [];
  const add = (name: string) => {
    if (symbols.has(name)) return;
    work.length = 0;
    work.push(name);
    while (work.length > 0) {
      let minIdx = 0;
      let next = work[0];
      for (let i = 1; i < work.length; i++) {
        const candidate = work[i];
        if (candidate < next) {
          next = candidate;
          minIdx = i;
        }
      }
      const last = work.pop()!;
      if (minIdx < work.length) work[minIdx] = last;
      if (symbols.has(next)) continue;
      const spec = getSymbolSpec(next, state);
      symbols.set(next, spec);
      for (let index = 0; index < spec.deps.length; index++) {
        const dep = spec.deps[index];
        if (!symbols.has(dep)) work.push(dep);
      }
      for (let index = 0; index < spec.axioms.length; index++) {
        const entry = spec.axioms[index];
        axioms.set(getAxiomKey(entry), entry);
      }
    }
  };
  const flattened = encoder.flattener.flattened;
  const hasFlattened = flattened.size > 0;
  const seenBuiltins = new Set<string>();
  const visitToken = (token: string) => {
    if (seenBuiltins.has(token)) return;
    seenBuiltins.add(token);
    const builtin = getTlaName(token);
    if (builtin !== undefined) add(builtin);
  };
  const visitFast = (text: string) => {
    let pos = text.indexOf(TLA_PREFIX);
    if (pos === -1) return;
    const length = text.length;
    const prefixLen = TLA_PREFIX.length;
    while (pos !== -1) {
      if (
        pos === 0 ||
        text.charCodeAt(pos - 1) <= 32 ||
        text.charCodeAt(pos - 1) === 40 ||
        text.charCodeAt(pos - 1) === 41
      ) {
        let end = pos + prefixLen;
        while (end < length) {
          const nextCode = text.charCodeAt(end);
          if (nextCode <= 32 || nextCode === 40 || nextCode === 41) break;
          end++;
        }
        if (end > pos + prefixLen) visitToken(text.slice(pos, end));
        pos = text.indexOf(TLA_PREFIX, end);
      } else {
        pos = text.indexOf(TLA_PREFIX, pos + prefixLen);
      }
    }
  };
  const visit = (text: string) => {
    if (!hasFlattened || (!text.includes("__flatnd__") && !text.includes("__omitted__"))) {
      visitFast(text);
      return;
    }
    if (!text.includes("smt__")) return;
    const pending: { depth: number; text: string }[] = [];
    const length = text.length;
    let depth = 0;
    let prevWasOpen = false;
    let index = 0;
    while (index < length) {
      const code = text.charCodeAt(index);
      if (code <= 32) {
        index++;
        continue;
      }
      if (code === 40) {
        depth++;
        prevWasOpen = true;
        index++;
        continue;
      }
      if (code === 41) {
        if (pending.length > 0 && pending[pending.length - 1].depth === depth) {
          visit(pending.pop()?.text ?? "");
        }
        depth--;
        prevWasOpen = false;
        index++;
        continue;
      }
      const start = index;
      index++;
      while (index < length) {
        const nextCode = text.charCodeAt(index);
        if (nextCode <= 32 || nextCode === 40 || nextCode === 41) break;
        index++;
      }
      if (
        index - start > 5 &&
        code === 115 &&
        text.charCodeAt(start + 1) === 109 &&
        text.charCodeAt(start + 2) === 116 &&
        text.charCodeAt(start + 3) === 95 &&
        text.charCodeAt(start + 4) === 95
      ) {
        const token = text.slice(start, index);
        if (seenBuiltins.has(token)) {
          prevWasOpen = false;
          continue;
        }
        const flat = flattened.get(token);
        if (flat === undefined) {
          seenBuiltins.add(token);
          const builtin = getTlaName(token);
          if (builtin !== undefined) add(builtin);
        } else {
          if (flat.kind !== "") add(flat.kind);
          if (prevWasOpen) pending.push({ depth, text: flat.visit });
          else visit(flat.visit);
        }
      }
      prevWasOpen = false;
    }
  };
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (typeof entry === "string") {
      if (
        entry.charCodeAt(1) === 100 &&
        entry.charCodeAt(18) !== 84 &&
        entry.startsWith("(declare-fun ")
      ) {
        continue;
      }
      visit(entry);
    } else if ("omitted" in entry) {
      visit(entry.omitted);
    }
  }
  if (isCompact && state.stringSymbols.length > 1) {
    const distinct = groundAxiom(
      "StrLitDistinct",
      [],
      `(distinct ${state.stringSymbols.join(" ")})`,
    );
    axioms.set(getAxiomKey(distinct), distinct);
  }
  return { symbols, axioms };
};

const HYPOTHESIS: Mode = { isOmitted: false, polarity: "Negative", at: undefined, depth: 0 };
const HYPOTHESIS_OMITTED: Mode = { isOmitted: true, polarity: "Negative", at: undefined, depth: 0 };
const GOAL_MODE: Mode = { isOmitted: false, polarity: "Positive", at: undefined, depth: 0 };

const UNSUPPORTED_EXPANDED: Binding = { kind: "unsupported", reason: "an expanded definition" };
const UNSUPPORTED_INSTANCE: Binding = { kind: "unsupported", reason: "an instance" };
const UNSUPPORTED_DEFN: Binding = { kind: "unsupported", reason: "a definition" };
const UNSUPPORTED_FACT: Binding = { kind: "unsupported", reason: "a reference to a fact" };

const isExpanded = (hyp: Extract<Hyp, { kind: "Defn" }>) =>
  hyp.definition.kind === "Bpragma" ||
  (hyp.definition.kind === "Operator" && hyp.visibility === "Visible");

const isSecondOrder = (expression: Expr) =>
  expression.kind === "Sequent" &&
  expression.sequent.context.some((hyp) => hyp.kind === "Fresh" && hyp.shape > 0);

interface EncodedContext {
  env: Env | undefined;
  entries: Entry[];
}

const prepareSmtHyps = (hyps: Hyp[], isAll: boolean): Hyp[] => {
  let out: Hyp[] | undefined;
  for (let i = 0; i < hyps.length; i++) {
    const hyp = hyps[i];
    let mapped: Hyp;
    if (isAll) {
      mapped = mapHyp(hyp, simplifyAndSortRecords, "all");
    } else if (hyp.kind === "Fact") {
      if (hyp.visibility === "Hidden") continue;
      const expression = simplifyAndSortRecords(hyp.expression);
      mapped = expression === hyp.expression ? hyp : { ...hyp, expression };
    } else if (hyp.kind === "Fresh") {
      if (!hyp.domain || hyp.domainVisibility === "Hidden") continue;
      const domain = simplifyAndSortRecords(hyp.domain);
      mapped = domain === hyp.domain ? hyp : { ...hyp, domain };
    } else {
      continue;
    }
    if (mapped !== hyp) {
      if (out === undefined) out = hyps.slice();
      out[i] = mapped;
    }
  }
  return out ?? hyps;
};

const EMPTY_REST_SEQUENT: Sequent = { context: [], active: { kind: "Internal", builtin: "TRUE" } };

const encodeContext = (sequent: Sequent, encoder: Encoder, isCompact: boolean): EncodedContext => {
  const context = sequent.context;
  const isTyped = encoder.encoding.isTyped;
  const base: Binding[] = [];
  const env: Env = createBaseEnv(base);
  const pushBase = (binding: Binding) => {
    base.push(binding);
    env.baseLen = base.length;
  };
  const entries: Entry[] = [];
  const pushEntries = (items: Entry[]) => {
    for (let i = 0; i < items.length; i++) entries.push(items[i]);
  };
  for (let index = 0; index < context.length; index++) {
    const hyp = context[index];
    switch (hyp.kind) {
      case "Fresh": {
        const symbol = getUniqueName(encoder, hyp.name);
        if (hyp.shape > 0) {
          pushBase({ kind: "operator", symbol, arity: hyp.shape });
          entries.push(declare(symbol, hyp.shape));
          break;
        }
        const restSequent: Sequent = isTyped
          ? { context: context.slice(index + 1), active: sequent.active }
          : EMPTY_REST_SEQUENT;
        const declared = declareConstant(
          encoder,
          hyp,
          hyp.domainVisibility === "Visible" ? hyp.domain : undefined,
          restSequent,
          env,
          HYPOTHESIS,
        );
        const binding: Binding = { kind: "constant", symbol, type: declared.type };
        const declaration = declare(symbol, 0, getSort(declared.type));
        const guard = declared.getGuard(symbol);
        pushBase(binding);
        entries.push(declaration);
        if (guard !== undefined) pushEntries(getEntries(encoder, `(assert ${guard})`));
        break;
      }
      case "Flex": {
        const symbol = getUniqueName(encoder, hyp.name);
        const primed = getUniqueName(encoder, `${hyp.name}_prime`);
        let type;
        let primedType;
        if (isTyped) {
          const rest: Expr = {
            kind: "Sequent",
            sequent: { context: context.slice(index + 1), active: sequent.active },
          };
          type = searchDeclarationType(encoder, rest, true, env, HYPOTHESIS);
          const variable: Binding = { kind: "variable", name: hyp.name, symbol, primed, type };
          primedType = searchDeclarationType(
            encoder,
            rest,
            true,
            push(env, variable),
            HYPOTHESIS,
            `${hyp.name}#prime`,
          );
        }
        pushBase({ kind: "variable", name: hyp.name, symbol, primed, type, primedType });
        entries.push(declare(symbol, 0, getSort(type)), declare(primed, 0, getSort(primedType)));
        break;
      }
      case "Defn": {
        const definition = hyp.definition;
        if (isExpanded(hyp)) {
          pushBase(UNSUPPORTED_EXPANDED);
          break;
        }
        if (definition.kind === "Instance") {
          pushBase(UNSUPPORTED_INSTANCE);
          entries.push(`; omitted declaration of '${definition.name}' (missing type)`);
          break;
        }
        if (definition.kind === "Recursive") {
          const symbol = getUniqueName(encoder, `CONSTANT_${definition.name}_`);
          pushBase({ kind: "operator", symbol, arity: definition.shape });
          entries.push(declare(symbol, definition.shape));
          break;
        }
        if (definition.kind !== "Operator") {
          pushBase(UNSUPPORTED_DEFN);
          break;
        }
        const body = definition.body;
        const params = body.kind === "Lambda" ? body.params : [];
        if (params.some((param) => param.shape > 0)) {
          pushBase({
            kind: "secondOrder",
            name: definition.name,
            shapes: params.map((param) => param.shape),
          });
          entries.push(`; omitted declaration of '${definition.name}' (second-order)`);
          break;
        }
        const symbol = getUniqueName(encoder, definition.name);
        const type =
          isTyped && hyp.visibility === "Hidden" && body.kind !== "Lambda"
            ? searchDeclarationType(
                encoder,
                {
                  kind: "Sequent",
                  sequent: { context: context.slice(index + 1), active: sequent.active },
                },
                true,
                env,
                HYPOTHESIS,
              )
            : undefined;
        if (type !== undefined) {
          pushBase({ kind: "constant", symbol, type });
          entries.push(declare(symbol, 0, getSort(type)));
        } else {
          pushBase({ kind: "operator", symbol, arity: params.length });
          entries.push(declare(symbol, params.length));
        }
        break;
      }
      case "Fact": {
        if (hyp.visibility === "Hidden") {
          pushBase(UNSUPPORTED_FACT);
          if (!isCompact) entries.push("; hidden fact");
          break;
        }
        const isOmitted = isSecondOrder(hyp.expression);
        const factEntries = getEntries(
          encoder,
          `(assert ${encodeBool(encoder, hyp.expression, env, isOmitted ? HYPOTHESIS_OMITTED : HYPOTHESIS)})`,
        );
        pushBase(UNSUPPORTED_FACT);
        if (isOmitted) {
          for (let i = 0; i < factEntries.length; i++) {
            const entry = factEntries[i];
            entries.push(typeof entry === "string" ? { omitted: entry } : entry);
          }
          if (!isCompact) entries.push("; omitted fact (second-order)");
        } else {
          pushEntries(factEntries);
        }
        break;
      }
    }
  }
  return { env, entries };
};

interface SmtHeader {
  version: string;
  id: number;
  location: string;
  logic: string;
}

const isWordCharCode = (c: number) =>
  (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

const hasIdvWord = (line: string): boolean => {
  let pos = line.indexOf("Idv");
  while (pos !== -1) {
    const before = pos === 0 ? 0 : line.charCodeAt(pos - 1);
    const after = pos + 3 < line.length ? line.charCodeAt(pos + 3) : 0;
    if (!isWordCharCode(before) && !isWordCharCode(after)) return true;
    pos = line.indexOf("Idv", pos + 3);
  }
  return false;
};

export const encodeSmt = (
  prepared: Sequent,
  session: EncodingSession,
  header: SmtHeader,
  encoding: SmtEncoding,
  isCompact = false,
) => {
  const preparedSequent: Sequent = {
    context: prepareSmtHyps(prepared.context, encoding.rewriteLevel !== 0),
    active: simplifyAndSortRecords(prepared.active),
  };
  const sequent = simplifySets(preparedSequent, encoding.rewriteLevel);
  const encoder = createEncoder(session, encoding);
  const context = encodeContext(sequent, encoder, isCompact);
  const goal = isSecondOrder(sequent.active)
    ? []
    : getEntries(
        encoder,
        `(assert (! (not ${encodeBool(encoder, sequent.active, context.env, GOAL_MODE)}) :named |Goal|))`,
      );
  const resolve = createPrinter(encoder.declared);
  const allEntries = goal.length === 0 ? context.entries : context.entries.concat(goal);
  const collected = collectSymbols(allEntries, encoder, isCompact);
  const sortedSymbols = [...collected.symbols].sort((left, right) =>
    compareNames(left[0], right[0]),
  );
  const declarations: string[] = [];
  for (let i = 0; i < sortedSymbols.length; i++) {
    const decl = sortedSymbols[i][1].declaration;
    if (decl !== undefined) declarations.push(decl);
  }
  const labels = new Set<string>();
  // Deviation from tlapm: it repeats a label, such as for "b a" # "z" and "a" # "z b", and Z3 stops.
  const getUniqueLabel = (label: string): string => {
    let current = label;
    for (;;) {
      if (labels.has(current)) {
        current = `${current}'`;
        continue;
      }
      labels.add(current);
      return current;
    }
  };
  const sortedAxioms = [...collected.axioms.values()].sort(compareAxioms);
  const keys = collected.axioms as unknown as Set<string>;
  if (isCompact) {
    const parts: string[] = [`(set-logic ${header.logic})\n`, ""];
    let isIdvUsed = false;
    const emitLine = (line: string) => {
      if (!isIdvUsed && hasIdvWord(line)) isIdvUsed = true;
      if (line.charCodeAt(0) !== 59) parts.push(`${resolve(line)}\n`);
    };
    for (let i = 0; i < declarations.length; i++) emitLine(declarations[i]);
    for (let i = 0; i < sortedAxioms.length; i++) {
      const entry = sortedAxioms[i];
      if (entry.formula === undefined) continue;
      const uniqueLabel = getUniqueLabel(entry.label);
      if (
        entry.resolvedFormula !== undefined &&
        entry.boundNames !== undefined &&
        resolve.canUsePreResolved(entry.boundNames)
      ) {
        if (!isIdvUsed && hasIdvWord(entry.formula)) isIdvUsed = true;
        parts.push(`(assert (! ${entry.resolvedFormula} :named |${uniqueLabel}|))\n`);
      } else {
        emitLine(`(assert (! ${entry.formula} :named |${uniqueLabel}|))`);
      }
    }
    const ctxEntries = context.entries;
    for (let i = 0; i < ctxEntries.length; i++) {
      const entry = ctxEntries[i];
      if (typeof entry === "string") {
        emitLine(entry);
      } else if (!("omitted" in entry)) {
        const subLines = entry.getLines(keys);
        for (let j = 0; j < subLines.length; j++) emitLine(subLines[j]);
      }
    }
    for (let i = 0; i < goal.length; i++) {
      const entry = goal[i];
      if (typeof entry === "string") {
        emitLine(entry);
      } else if (!("omitted" in entry)) {
        const subLines = entry.getLines(keys);
        for (let j = 0; j < subLines.length; j++) emitLine(subLines[j]);
      }
    }
    if (!isIdvUsed) {
      const ctx = sequent.context;
      for (let i = 0; i < ctx.length; i++) {
        const hyp = ctx[i];
        if (
          hyp.kind === "Defn" &&
          (hyp.definition.kind === "Operator" || hyp.definition.kind === "Recursive") &&
          !isExpanded(hyp)
        ) {
          isIdvUsed = true;
          break;
        }
      }
    }
    if (isIdvUsed) parts[1] = "(declare-sort Idv 0)\n";
    parts.push("(check-sat)\n(exit)\n");
    return parts.join("");
  }
  const axioms: string[] = [];
  const axiomMeta: (Axiom | undefined)[] = [];
  const axiomLabels: string[] = [];
  axioms.length = sortedAxioms.length;
  axiomMeta.length = sortedAxioms.length;
  axiomLabels.length = sortedAxioms.length;
  for (let i = 0; i < sortedAxioms.length; i++) {
    const entry = sortedAxioms[i];
    if (entry.formula === undefined) {
      axioms[i] = "; omitted fact (second-order)";
      axiomMeta[i] = undefined;
      axiomLabels[i] = "";
    } else {
      const uniqueLabel = getUniqueLabel(entry.label);
      axioms[i] = `(assert (! ${entry.formula} :named |${uniqueLabel}|))`;
      axiomMeta[i] = entry;
      axiomLabels[i] = uniqueLabel;
    }
  }
  const pushResolvedLines = (target: string[], entries: Entry[]) => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (typeof entry === "string") {
        target.push(entry);
      } else if (!("omitted" in entry)) {
        const subLines = entry.getLines(keys);
        for (let j = 0; j < subLines.length; j++) target.push(subLines[j]);
      }
    }
  };
  const hypotheses: string[] = declarations.concat(axioms);
  pushResolvedLines(hypotheses, context.entries);
  const lines = goal.length === 0 ? hypotheses : hypotheses.slice();
  if (goal.length > 0) pushResolvedLines(lines, goal);
  let isIdvUsed = false;
  for (let i = 0; i < lines.length; i++) {
    if (hasIdvWord(lines[i])) {
      isIdvUsed = true;
      break;
    }
  }
  if (!isIdvUsed) {
    const ctx = sequent.context;
    for (let i = 0; i < ctx.length; i++) {
      const hyp = ctx[i];
      if (
        hyp.kind === "Defn" &&
        (hyp.definition.kind === "Operator" || hyp.definition.kind === "Recursive") &&
        !isExpanded(hyp)
      ) {
        isIdvUsed = true;
        break;
      }
    }
  }
  const declCount = declarations.length;
  const axiomEnd = declCount + axioms.length;
  const resolveLineAt = (index: number, line: string): string => {
    if (index >= declCount && index < axiomEnd) {
      const entry = axiomMeta[index - declCount];
      if (
        entry !== undefined &&
        entry.resolvedFormula !== undefined &&
        entry.boundNames !== undefined &&
        resolve.canUsePreResolved(entry.boundNames)
      ) {
        return `(assert (! ${entry.resolvedFormula} :named |${axiomLabels[index - declCount]}|))`;
      }
    }
    return resolve(line);
  };
  const printCommand = (line: string, index: number) => {
    if (line.startsWith(";")) return line;
    const command = layOutCommand(resolveLineAt(index, line));
    const name = /:named \|([^|]*)\|\)\)$/.exec(line)?.[1];
    if (name === undefined) return command;
    return `;; ${name === "Goal" ? name : `Axiom: ${name}`}\n${command}`;
  };
  return [
    `;; TLA+ Proof Manager ${header.version}\n`,
    `;; Proof obligation #${header.id}\n`,
    `;; Generated from ${header.location}\n\n`,
    `(set-logic ${header.logic})\n\n`,
    ";; Sorts\n\n",
    isIdvUsed ? "(declare-sort Idv 0)\n" : "",
    "\n;; Hypotheses\n\n",
    hypotheses.length === 0 ? "\n" : "",
    ...lines.map((line, index) => `${printCommand(line, index)}\n\n`),
    "(check-sat)\n(exit)\n",
  ].join("");
};
