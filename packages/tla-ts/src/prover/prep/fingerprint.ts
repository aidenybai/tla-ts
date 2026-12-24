import { TlapmBugError } from "../../errors";
import type { PrintedObligation } from "../../obligations";
import {
  adjoin,
  getCitedDefinition,
  isBuiltinApply,
  type Builtin,
  type Expr,
  type Scope,
  type Sequent,
} from "../../obligations/expression";
import { getLevelInfo } from "../../obligations/levels";
import { isConstantDefinition } from "../../obligations/temporal";
import { LEVEL_PREFIXES } from "./action";
import { getMd5 } from "./md5";
import { FRONTENDS, type findMethods } from "./methods";

const BUILTIN_NUMBERS: Builtin[] = [
  "TRUE",
  "FALSE",
  "Implies",
  "Equiv",
  "Conj",
  "Disj",
  "Neg",
  "Eq",
  "Neq",
  "STRING",
  "BOOLEAN",
  "SUBSET",
  "UNION",
  "DOMAIN",
  "Subseteq",
  "Mem",
  "Notmem",
  "Setminus",
  "Cap",
  "Cup",
  "Prime",
  "StrongPrime",
  "Leadsto",
  "ENABLED",
  "UNCHANGED",
  "Cdot",
  "Actplus",
  "Diamond",
  "Nat",
  "Int",
  "Real",
  "Plus",
  "Minus",
  "Uminus",
  "Times",
  "Ratio",
  "Quotient",
  "Remainder",
  "Exp",
  "Infinity",
  "Lteq",
  "Lt",
  "Gteq",
  "Gt",
  "Divides",
  "Range",
  "Seq",
  "Len",
  "BSeq",
  "Cat",
  "Append",
  "Head",
  "Tail",
  "SubSeq",
  "SelectSeq",
  "OneArg",
  "Extend",
  "Print",
  "PrintT",
  "Assert",
  "JavaTime",
  "TLCGet",
  "TLCSet",
  "Permutations",
  "SortSeq",
  "RandomElement",
  "Any",
  "ToString",
  "Unprimable",
  "Irregular",
];

const BULLETS = { And: 0, Or: 1, Refs: 2 };

const QUANTIFIERS = { Forall: 0, Exists: 1 };

const MODALS = { Box: 0, Dia: 1 };

const FAIRNESS = { Weak: 0, Strong: 1 };

// Flat integer encoding for fingerprint stack entries (zero object allocations):
//   -1..-8  : unreferenced Hyp with label HYP_LABELS[-tag]
//   -9      : Pragma
//   -10     : None
//   -11     : unreferenced Var
//   <= -16  : VarIndex(index = -tag - 15)
//   > 0     : HypIndex(index = tag >>> 1, isEnabledOnly = (tag & 1) === 1)
const HYP_CON = -1;
const HYP_VAR = -2;
const HYP_HYP = -3;
const IDENT_PRAGMA = -9;
const IDENT_NONE = -10;
const IDENT_VAR = -11;

const HYP_LABELS = ["", "CON", "VAR", "HYP", "CONSTANT", "STATE", "ACTION", "TEMPORAL", "Unknown"];

const LEVEL_HYP_TAG = {
  Constant: -4,
  State: -5,
  Action: -6,
  Temporal: -7,
  Unknown: -8,
};

const OCAML_ESCAPES: Record<number, string> = {
  0x22: '\\"',
  0x5c: "\\\\",
  0x0a: "\\n",
  0x09: "\\t",
  0x0d: "\\r",
  0x08: "\\b",
};

const TEXT_ENCODER = new TextEncoder();

const BUILTIN_LABELS: Record<string, string> = Object.fromEntries([
  ["BoxTrue", "$Box"],
  ["BoxFalse", "$FakeBox"],
  ...BUILTIN_NUMBERS.map((builtin, index) => [builtin, `$${index}`]),
]);

const quoteString = (value: string) => {
  let isPlainAscii = true;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e || code === 0x22 || code === 0x5c) {
      isPlainAscii = false;
      break;
    }
  }
  if (isPlainAscii) return `"${value}"`;
  const bytes = TEXT_ENCODER.encode(value);
  let result = '"';
  for (let index = 0; index < bytes.length; index++) {
    const byte = bytes[index];
    result +=
      OCAML_ESCAPES[byte] ??
      (byte < 0x20 || byte > 0x7e
        ? `\\${String(byte).padStart(3, "0")}`
        : String.fromCharCode(byte));
  }
  return `${result}"`;
};

const isMethodArgument = (argument: Expr) => argument.kind === "Num" || argument.kind === "String";

export interface ProofFingerprint {
  key: string;
  failureKey?: string;
  legacyResults: "all" | "failures" | "none";
}

const fpStack: number[] = [];

const computeFingerprint = (
  sequent: Sequent,
  purpose: "Isabelle" | ReadonlySet<string> | undefined,
  prefix: string,
): ProofFingerprint => {
  const isComment = purpose === "Isabelle";
  const hasFrontends = !isComment && purpose !== undefined && purpose.size > 0;
  const isEnabledAlone = hasFrontends && purpose.size === 1 && purpose.has("expandenabled");
  let legacyResults: ProofFingerprint["legacyResults"] = "all";
  const stack = fpStack;
  const stackBase = stack.length;
  let nextHyp = 1;
  let nextVariable = 1;
  const getEntry = (index: number) => {
    const pos = stack.length - index;
    if (pos < stackBase || pos >= stack.length) throw new TlapmBugError();
    return stack[pos];
  };
  const pop = () => {
    if (stack.length <= stackBase) throw new TlapmBugError();
    return stack.pop()!;
  };
  const pushVariables = (count: number) => {
    for (let index = 0; index < count; index++) stack.push(IDENT_VAR);
  };
  const popVariables = (count: number) => {
    const entries: number[] = [];
    entries.length = count;
    for (let index = count - 1; index >= 0; index--) entries[index] = pop();
    return entries;
  };
  const getVariableNumber = (entry: number) => {
    if (entry <= -16) return -entry - 15;
    if (entry === IDENT_VAR) return 0;
    throw new TlapmBugError();
  };
  const printList = (items: Expr[], operator?: Expr) => {
    // tlapm prints a singleton pragma like an empty list.
    if (items.length === 0) {
      legacyResults = "none";
      return "";
    }
    let result = printExpr(items[0], operator);
    for (let index = 1; index < items.length; index++) {
      result += `,${printExpr(items[index])}`;
    }
    return result;
  };

  // Deviation from tlapm: Omitting repeated and unbounded domains can reuse a proof for a different binder.
  const printBounds = (
    entries: number[],
    expression: Extract<Expr, { kind: "Quant" | "Fcn" | "SetOf" }>,
  ) => {
    const bounds = expression.bounds;
    let result =
      !isComment && (expression.kind === "Fcn" || bounds.length > 1) ? `${bounds.length};` : "";
    for (let index = 0; index < bounds.length; index++) {
      const domain = bounds[index].domain;
      if (isComment && domain.kind !== "Domain") continue;
      // OCaml evaluates the tail of Stack.popn first. tlapm reverses the result except in Quant.
      const position = isComment && expression.kind !== "Quant" ? bounds.length - index - 1 : index;
      const number = getVariableNumber(entries[position]);
      const value = domain.kind === "Domain" ? printExpr(domain.expression) : domain.kind;
      result += `${number}:${value},`;
    }
    return result;
  };

  const printBound = (count: number, body: Expr) => {
    pushVariables(count);
    const text = printExpr(body);
    return { text, entries: popVariables(count) };
  };

  const printNumbers = (entries: number[]) => {
    let result = !isComment && entries.length > 1 ? `${entries.length};` : "";
    for (let index = 0; index < entries.length; index++) {
      result += `${getVariableNumber(entries[isComment ? entries.length - index - 1 : index])}.`;
    }
    return result;
  };

  const printExpr = (expression: Expr, operator?: Expr): string => {
    switch (expression.kind) {
      case "Ix": {
        const pos = stack.length - expression.index;
        if (pos < stackBase || pos >= stack.length) throw new TlapmBugError();
        const ident = stack[pos];
        if (ident > 0) {
          stack[pos] = ident & ~1;
          return `$HYP(${ident >>> 1})`;
        }
        if (ident >= -8) {
          const index = nextHyp++;
          const enabledBit =
            isEnabledAlone && operator?.kind === "Internal" && operator.builtin === "ENABLED"
              ? 1
              : 0;
          stack[pos] = (index << 1) | enabledBit;
          return `$${HYP_LABELS[-ident]}(${index})`;
        }
        if (ident <= -16) return `$PRM(${-ident - 15})`;
        if (ident === IDENT_VAR) {
          const index = nextVariable++;
          stack[pos] = -(index + 15);
          return `$PRM(${index})`;
        }
        if (ident === IDENT_PRAGMA) return "";
        return `$V(${expression.index}SHOULD_NOT_APPEAR)`;
      }
      case "Opaque":
        return expression.name;
      case "Internal":
        return BUILTIN_LABELS[expression.builtin];
      case "Lambda": {
        const bound = printBound(expression.params.length, expression.body);
        return `$Lam(${printNumbers(bound.entries)}${bound.text})`;
      }
      case "Sequent":
        if (isComment) {
          const previousHyp = nextHyp;
          const previousVariable = nextVariable;
          nextHyp = 1;
          nextVariable = 1;
          const text = printSequent(expression.sequent);
          nextHyp = previousHyp;
          nextVariable = previousVariable;
          return text;
        }
        // Deviation from tlapm: Nested sequents share the outer scope and its numbering.
        return `$Sequent(${printSequent(expression.sequent)})`;
      case "Apply":
        if (
          isComment &&
          expression.operator.kind === "Ix" &&
          getEntry(expression.operator.index) === IDENT_PRAGMA
        )
          return "";
        return `$OpApp(${printExpr(expression.operator)};${printList(expression.args, expression.operator)})`;
      case "With":
      case "Parens":
        return printExpr(expression.expression);
      case "If":
        return `$If(${printExpr(expression.condition)},${printExpr(expression.consequent)},${printExpr(expression.alternative)})`;
      case "List":
        return `$List(${BULLETS[expression.bullet]};${printList(expression.items)})`;
      case "Let": {
        let definitionsText = "";
        for (let index = 0; index < expression.definitions.length; index++) {
          const definition = expression.definitions[index];
          if (definition.kind !== "Operator" && definition.kind !== "Bpragma")
            throw new TlapmBugError();
          definitionsText += `${printExpr(definition.body)}.`;
          stack.push(IDENT_VAR);
        }
        const body = printExpr(expression.body);
        // Deviation from tlapm: A proof of LET A == TRUE B == FALSE IN A must not prove IN B.
        const entries = popVariables(expression.definitions.length);
        if (isComment) return definitionsText + body;
        return `$Let(${printNumbers(entries)};${definitionsText}${body})`;
      }
      case "Quant": {
        const bound = printBound(expression.bounds.length, expression.body);
        return `$Quant(${QUANTIFIERS[expression.quantifier]};${printBounds(bound.entries, expression)}.${bound.text})`;
      }
      case "Tquant": {
        const bound = printBound(expression.names.length, expression.body);
        return `$Tquant(${QUANTIFIERS[expression.quantifier]}${printNumbers(bound.entries)}${bound.text})`;
      }
      case "Choose": {
        const bound = printBound(1, expression.body);
        const number = getVariableNumber(bound.entries[0]);
        return expression.domain
          ? `$Bch(${number}:${printExpr(expression.domain)};${bound.text})`
          : `$Ch(${number}:${bound.text})`;
      }
      case "SetSt": {
        const bound = printBound(1, expression.body);
        return `$SSt(${getVariableNumber(bound.entries[0])}:${printExpr(expression.domain)};${bound.text})`;
      }
      case "SetOf": {
        const bound = printBound(expression.bounds.length, expression.element);
        return `$Sof(${printBounds(bound.entries, expression)}.${bound.text})`;
      }
      case "Fcn": {
        const bound = printBound(expression.bounds.length, expression.body);
        return `$Fcn(${printBounds(bound.entries, expression)}.${bound.text})`;
      }
      case "SetEnum":
        return `$Set(${printList(expression.elements)})`;
      case "Tuple":
        return `$Tup(${printList(expression.elements)})`;
      case "Product":
        return `$Prod(${printList(expression.factors)})`;
      case "FcnApp":
        return `$FcnApp(${printExpr(expression.function)};${printList(expression.args)})`;
      case "Arrow":
        return `$Arrow(${printExpr(expression.domain)},${printExpr(expression.range)})`;
      case "Rect":
      case "Record": {
        const fields = expression.fields;
        let fieldsText = "";
        for (let index = 0; index < fields.length; index++) {
          const field = fields[index];
          if (index > 0) fieldsText += ",";
          fieldsText += `(${field.name},${printExpr(field.value)})`;
        }
        return `$${expression.kind}(${fieldsText})`;
      }
      case "Except": {
        const base = printExpr(expression.function);
        let specsText = "";
        for (let index = 0; index < expression.specs.length; index++) {
          const spec = expression.specs[index];
          let trail = "";
          for (let pointIndex = 0; pointIndex < spec.trail.length; pointIndex++) {
            const point = spec.trail[pointIndex];
            trail += point.kind === "Dot" ? `.${point.field}` : `.${printExpr(point.expression)}`;
          }
          if (index > 0) specsText += ",";
          specsText += `(${trail}=${printExpr(spec.value)})`;
        }
        return `$Except(${base},${specsText})`;
      }
      case "Dot":
        return `$Dot(${printExpr(expression.expression)},${expression.field})`;
      case "Sub":
      case "Tsub":
        return `$${expression.kind}(${MODALS[expression.modal]},${printExpr(expression.action)},${printExpr(expression.subscript)})`;
      case "Fair":
        return `$Fair(${FAIRNESS[expression.fairness]},${printExpr(expression.subscript)},${printExpr(expression.action)})`;
      case "Case": {
        if (!expression.other) legacyResults = "none";
        let armsText = "";
        for (let index = 0; index < expression.arms.length; index++) {
          const arm = expression.arms[index];
          if (index > 0) armsText += ",";
          armsText += `(${printExpr(arm.condition)},${printExpr(arm.body)})`;
        }
        return `$Case(${armsText},${expression.other ? printExpr(expression.other) : ""})`;
      }
      case "String":
        return quoteString(expression.value);
      case "Num":
        return `$Num(${expression.integer},${expression.fraction})`;
      case "At":
        return "$At";
      case "Bang":
        throw new TlapmBugError();
    }
  };

  // Deviation from tlapm: Only a standalone TRUE pragma can be erased without changing a claim.
  const printAssertion = (context: Sequent["context"], index: number, expression: Expr) => {
    if (isComment) return printExpr(expression);
    const cited = getCitedDefinition(context, index, expression);
    if (cited?.definition.kind !== "Bpragma") return printExpr(expression);
    const body = cited.definition.body;
    const value =
      expression.kind !== "Apply"
        ? body
        : body.kind === "Lambda" &&
            expression.args.length === body.params.length &&
            expression.args.every(isMethodArgument)
          ? body.body
          : undefined;
    return value?.kind === "Internal" && value.builtin === "TRUE" ? "" : printExpr(expression);
  };

  const printSequent = (inner: Sequent): string => {
    const context = inner.context;
    const count = context.length;
    for (let index = 0; index < count; index++) {
      const hyp = context[index];
      switch (hyp.kind) {
        case "Fresh":
          stack.push(hyp.domain ? HYP_CON : LEVEL_HYP_TAG[hyp.level]);
          break;
        case "Flex":
          stack.push(HYP_VAR);
          break;
        case "Defn": {
          const definition = hyp.definition;
          if (definition.kind === "Recursive") stack.push(HYP_CON);
          else if (isComment && definition.kind === "Bpragma") stack.push(IDENT_PRAGMA);
          else if (definition.kind === "Instance") throw new TlapmBugError();
          else stack.push(HYP_HYP);
          break;
        }
        case "Fact":
          stack.push(hyp.visibility === "Hidden" ? IDENT_NONE : HYP_HYP);
          break;
      }
    }
    const goal = printAssertion(context, count, inner.active);
    const parts: string[] = [`$Goal(${goal})`];
    if (goal === "") legacyResults = "none";
    let scopes: (Scope | undefined)[] | undefined;
    const getScope = (limit: number) => {
      if (scopes === undefined) {
        scopes = [undefined];
        let current: Scope | undefined;
        for (let position = 0; position < limit; position++) {
          current = adjoin(current, context[position]);
          scopes.push(current);
        }
      }
      return scopes[limit];
    };
    for (let index = count - 1; index >= 0; index--) {
      const entry = pop();
      const hyp = context[index];
      switch (hyp.kind) {
        case "Fresh": {
          if (!hyp.domain) {
            if (entry > 0) parts.push(`${LEVEL_PREFIXES[hyp.level]}${hyp.name}`);
            break;
          }
          if (hyp.domainVisibility === "Hidden") break;
          const number = entry > 0 ? String(entry >>> 1) : "_";
          parts.push(`$Dom(${number};${printExpr(hyp.domain)})`);
          break;
        }
        case "Flex":
          break;
        case "Defn": {
          if (entry <= 0) break;
          const definition = hyp.definition;
          if (definition.kind !== "Operator" && definition.kind !== "Bpragma") break;
          const hypIdx = entry >>> 1;
          if (hyp.visibility !== "Hidden" || definition.kind === "Bpragma") {
            parts.push(`$Def(${hypIdx};${printExpr(definition.body)})`);
            break;
          }
          const isEnabledOnly = (entry & 1) === 1;
          // Deviation from tlapm: Level changes can invalidate an action expansion.
          if (isEnabledAlone && !isEnabledOnly) {
            const info = getLevelInfo(getScope(index), definition.body);
            parts.push(`$Level(${hypIdx};${info.level};${info.weights.join(",")})`);
            break;
          }
          parts.push(
            !hasFrontends || isEnabledOnly
              ? `$Def(${hypIdx},${isConstantDefinition(definition.body, () => getScope(index)) ? 0 : 3})`
              : `$Hidden(${hypIdx};${printExpr(definition.body)})`,
          );
          break;
        }
        case "Fact": {
          if (hyp.visibility === "Hidden") break;
          const fact = printAssertion(context, index, hyp.expression);
          if (fact === "" && goal !== BUILTIN_LABELS.TRUE && legacyResults === "all")
            legacyResults = "failures";
          parts.push(`$Fact(${fact},${hyp.time.toLowerCase()})`);
          break;
        }
      }
    }
    return parts.join("");
  };

  try {
    const key = getMd5(prefix + printSequent(sequent));
    return { key, legacyResults };
  } finally {
    stack.length = stackBase;
  }
};

// tlapm prints its original fingerprint in the Isabelle lemma comment.
export const getIsabelleFingerprint = (sequent: Sequent) =>
  computeFingerprint(sequent, "Isabelle", "").key;

const getEnabledWitness = (sequent: Sequent) => {
  const active = sequent.active;
  if (!isBuiltinApply(active, "ENABLED") || active.args.length !== 1) return undefined;
  const action = active.args[0];
  if (action.kind !== "Ix") return undefined;
  const context = sequent.context;
  const index = context.length - action.index;
  const hyp = context[index];
  if (hyp?.kind !== "Defn" || hyp.visibility !== "Hidden" || hyp.definition.kind !== "Operator")
    return undefined;
  const pending = [hyp.definition.body];
  let witness: Extract<Expr, { kind: "Num" }> | undefined;
  while (pending.length > 0) {
    const item = pending.pop();
    if (item?.kind !== "Apply" || item.operator.kind !== "Internal" || item.args.length !== 2)
      return undefined;
    if (item.operator.builtin === "Conj") {
      pending.push(item.args[1], item.args[0]);
      continue;
    }
    const left = item.args[0];
    const right = item.args[1];
    if (item.operator.builtin !== "Eq" || !isBuiltinApply(left, "Prime") || left.args.length !== 1)
      return undefined;
    const target = left.args[0];
    if (target.kind !== "Ix" || context[index - target.index]?.kind !== "Flex") return undefined;
    if (
      right.kind !== "Num" ||
      right.fraction !== "" ||
      (witness && witness.integer !== right.integer)
    )
      return undefined;
    witness = right;
  }
  return witness;
};

export const getFingerprint = (
  obligation: PrintedObligation,
  methods?: ReturnType<typeof findMethods>,
): ProofFingerprint => {
  const frontends = methods?.frontends;
  let prefix = "";
  if (frontends !== undefined && frontends.size > 0) {
    for (const frontend of FRONTENDS) if (frontends.has(frontend)) prefix += `${frontend};`;
    if (frontends.has("enabledaxioms")) prefix += String(methods?.isEnabledAxiomsSound);
  }
  const sequent = obligation.sequent;
  const exact = computeFingerprint(sequent, frontends, prefix);
  if (frontends?.size !== 2 || !frontends.has("expandenabled") || !frontends.has("autouse"))
    return exact;
  // Deviation from tlapm: a hidden action can share an ENABLED proof only when the same value witnesses every assignment.
  const witness = getEnabledWitness(sequent);
  if (!witness) return exact;
  const shared = computeFingerprint(
    { context: sequent.context, active: witness },
    frontends,
    `${prefix}witness;`,
  );
  return { ...shared, failureKey: exact.key };
};
