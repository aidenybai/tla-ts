import { TlapmBugError } from "../../errors";
import {
  adjoin,
  type Bound,
  type Builtin,
  type Expr,
  type Scope,
  type Sequent,
} from "../../obligations/expression";
import { isConstantDefinition } from "../../obligations/temporal";
import { LEVEL_PREFIXES } from "./action";
import { getMd5 } from "./md5";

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

type Ident =
  | { kind: "Hyp"; label: string }
  | { kind: "HypIndex"; index: number }
  | { kind: "Var" }
  | { kind: "VarIndex"; index: number }
  | { kind: "Pragma" }
  | { kind: "None" };

interface Entry {
  ident: Ident;
  isUsed: boolean;
}

interface Counters {
  hyp: number;
  variable: number;
}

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

const getFingerprintText = (sequent: Sequent) => {
  const stack: Entry[] = [];
  const getEntry = (index: number) => {
    const entry = stack[stack.length - index];
    if (!entry) throw new TlapmBugError();
    return entry;
  };
  const push = (ident: Ident) => stack.push({ ident, isUsed: false });
  const pop = () => {
    const entry = stack.pop();
    if (!entry) throw new TlapmBugError();
    return entry;
  };
  const pushVariables = (count: number) => {
    for (let index = 0; index < count; index++) push({ kind: "Var" });
  };
  const popVariables = (count: number, isReversed: boolean) => {
    const entries: Entry[] = [];
    if (isReversed) {
      for (let index = count - 1; index >= 0; index--) entries[index] = pop();
    } else {
      for (let index = 0; index < count; index++) entries[index] = pop();
    }
    return entries;
  };
  const getVariableNumber = (entry: Entry) => {
    if (entry.ident.kind === "VarIndex") return entry.ident.index;
    if (entry.ident.kind === "Var") return 0;
    throw new TlapmBugError();
  };
  const getHypNumber = (entry: Entry) => {
    if (entry.ident.kind !== "HypIndex") throw new TlapmBugError();
    return entry.ident.index;
  };

  const printList = (counters: Counters, items: Expr[]) => {
    if (items.length === 0) return "";
    let result = printExpr(counters, items[0]);
    for (let index = 1; index < items.length; index++) {
      result += `,${printExpr(counters, items[index])}`;
    }
    return result;
  };

  const printBounds = (counters: Counters, entries: Entry[], bounds: Bound[]) => {
    let result = "";
    for (let index = 0; index < bounds.length; index++) {
      const domain = bounds[index].domain;
      if (domain.kind === "Domain") {
        result += `${getVariableNumber(entries[index])}:${printExpr(counters, domain.expression)},`;
      }
    }
    return result;
  };

  const printBound = (counters: Counters, count: number, body: Expr, isReversed: boolean) => {
    pushVariables(count);
    const text = printExpr(counters, body);
    return { text, entries: popVariables(count, isReversed) };
  };

  const printNumbers = (entries: Entry[]) => {
    let result = "";
    for (let index = 0; index < entries.length; index++) {
      result += `${getVariableNumber(entries[index])}.`;
    }
    return result;
  };

  const printExpr = (counters: Counters, expression: Expr): string => {
    switch (expression.kind) {
      case "Ix": {
        const entry = getEntry(expression.index);
        entry.isUsed = true;
        const ident = entry.ident;
        switch (ident.kind) {
          case "None":
            return `$V(${expression.index}SHOULD_NOT_APPEAR)`;
          case "Hyp": {
            const index = counters.hyp++;
            entry.ident = { kind: "HypIndex", index };
            return `$${ident.label}(${index})`;
          }
          case "Var": {
            const index = counters.variable++;
            entry.ident = { kind: "VarIndex", index };
            return `$PRM(${index})`;
          }
          case "HypIndex":
            return `$HYP(${ident.index})`;
          case "VarIndex":
            return `$PRM(${ident.index})`;
          case "Pragma":
            return "";
        }
      }
      case "Opaque":
        return expression.name;
      case "Internal":
        return BUILTIN_LABELS[expression.builtin];
      case "Lambda": {
        const bound = printBound(counters, expression.params.length, expression.body, true);
        return `$Lam(${printNumbers(bound.entries)}${bound.text})`;
      }
      case "Sequent":
        return printSequent(expression.sequent);
      case "Apply": {
        const operator = expression.operator;
        if (operator.kind === "Ix" && getEntry(operator.index).ident.kind === "Pragma") return "";
        return `$OpApp(${printExpr(counters, operator)};${printList(counters, expression.args)})`;
      }
      case "With":
      case "Parens":
        return printExpr(counters, expression.expression);
      case "If":
        return `$If(${printExpr(counters, expression.condition)},${printExpr(counters, expression.consequent)},${printExpr(counters, expression.alternative)})`;
      case "List":
        return `$List(${BULLETS[expression.bullet]};${printList(counters, expression.items)})`;
      case "Let": {
        let definitionsText = "";
        for (let index = 0; index < expression.definitions.length; index++) {
          const definition = expression.definitions[index];
          if (definition.kind !== "Operator" && definition.kind !== "Bpragma")
            throw new TlapmBugError();
          definitionsText += `${printExpr(counters, definition.body)}.`;
          push({ kind: "Var" });
        }
        const body = printExpr(counters, expression.body);
        for (let index = 0; index < expression.definitions.length; index++) pop();
        return `${definitionsText}${body}`;
      }
      // tlapm's fp_expr pairs a quantifier's bounds with its variables from the last one down.
      case "Quant": {
        const bound = printBound(counters, expression.bounds.length, expression.body, false);
        return `$Quant(${QUANTIFIERS[expression.quantifier]};${printBounds(counters, bound.entries, expression.bounds)}.${bound.text})`;
      }
      case "Tquant": {
        const bound = printBound(counters, expression.names.length, expression.body, true);
        return `$Tquant(${QUANTIFIERS[expression.quantifier]}${printNumbers(bound.entries)}${bound.text})`;
      }
      case "Choose": {
        const bound = printBound(counters, 1, expression.body, false);
        const number = getVariableNumber(bound.entries[0]);
        return expression.domain
          ? `$Bch(${number}:${printExpr(counters, expression.domain)};${bound.text})`
          : `$Ch(${number}:${bound.text})`;
      }
      case "SetSt": {
        const bound = printBound(counters, 1, expression.body, false);
        return `$SSt(${getVariableNumber(bound.entries[0])}:${printExpr(counters, expression.domain)};${bound.text})`;
      }
      case "SetOf": {
        const bound = printBound(counters, expression.bounds.length, expression.element, true);
        return `$Sof(${printBounds(counters, bound.entries, expression.bounds)}.${bound.text})`;
      }
      case "Fcn": {
        const bound = printBound(counters, expression.bounds.length, expression.body, true);
        return `$Fcn(${printBounds(counters, bound.entries, expression.bounds)}.${bound.text})`;
      }
      case "SetEnum":
        return `$Set(${printList(counters, expression.elements)})`;
      case "Tuple":
        return `$Tup(${printList(counters, expression.elements)})`;
      case "Product":
        return `$Prod(${printList(counters, expression.factors)})`;
      case "FcnApp":
        return `$FcnApp(${printExpr(counters, expression.function)};${printList(counters, expression.args)})`;
      case "Arrow":
        return `$Arrow(${printExpr(counters, expression.domain)},${printExpr(counters, expression.range)})`;
      case "Rect":
      case "Record": {
        const fields = expression.fields;
        let fieldsText = "";
        for (let index = 0; index < fields.length; index++) {
          const field = fields[index];
          if (index > 0) fieldsText += ",";
          fieldsText += `(${field.name},${printExpr(counters, field.value)})`;
        }
        return `$${expression.kind}(${fieldsText})`;
      }
      case "Except": {
        const base = printExpr(counters, expression.function);
        let specsText = "";
        for (let index = 0; index < expression.specs.length; index++) {
          const spec = expression.specs[index];
          let trail = "";
          for (let pointIndex = 0; pointIndex < spec.trail.length; pointIndex++) {
            const point = spec.trail[pointIndex];
            trail +=
              point.kind === "Dot"
                ? `.${point.field}`
                : `.${printExpr(counters, point.expression)}`;
          }
          if (index > 0) specsText += ",";
          specsText += `(${trail}=${printExpr(counters, spec.value)})`;
        }
        return `$Except(${base},${specsText})`;
      }
      case "Dot":
        return `$Dot(${printExpr(counters, expression.expression)},${expression.field})`;
      case "Sub":
      case "Tsub":
        return `$${expression.kind}(${MODALS[expression.modal]},${printExpr(counters, expression.action)},${printExpr(counters, expression.subscript)})`;
      case "Fair":
        return `$Fair(${FAIRNESS[expression.fairness]},${printExpr(counters, expression.subscript)},${printExpr(counters, expression.action)})`;
      case "Case": {
        let armsText = "";
        for (let index = 0; index < expression.arms.length; index++) {
          const arm = expression.arms[index];
          if (index > 0) armsText += ",";
          armsText += `(${printExpr(counters, arm.condition)},${printExpr(counters, arm.body)})`;
        }
        return `$Case(${armsText},${expression.other ? printExpr(counters, expression.other) : ""})`;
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

  const printSequent = (inner: Sequent): string => {
    const counters = { hyp: 1, variable: 1 };
    const context = inner.context;
    for (let index = 0; index < context.length; index++) {
      const hyp = context[index];
      switch (hyp.kind) {
        case "Fresh":
          push(
            hyp.domain
              ? { kind: "Hyp", label: "CON" }
              : { kind: "Hyp", label: LEVEL_PREFIXES[hyp.level] },
          );
          break;
        case "Flex":
          push({ kind: "Hyp", label: "VAR" });
          break;
        case "Defn": {
          const definition = hyp.definition;
          if (definition.kind === "Recursive") push({ kind: "Hyp", label: "CON" });
          else if (definition.kind === "Bpragma") push({ kind: "Pragma" });
          else if (definition.kind === "Instance") throw new TlapmBugError();
          else push({ kind: "Hyp", label: "HYP" });
          break;
        }
        case "Fact":
          push(hyp.visibility === "Hidden" ? { kind: "None" } : { kind: "Hyp", label: "HYP" });
          break;
      }
    }
    const parts: string[] = [`$Goal(${printExpr(counters, inner.active)})`];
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
    for (let index = context.length - 1; index >= 0; index--) {
      const entry = pop();
      const hyp = context[index];
      switch (hyp.kind) {
        case "Fresh": {
          if (!hyp.domain) {
            if (entry.isUsed) parts.push(`${LEVEL_PREFIXES[hyp.level]}${hyp.name}`);
            break;
          }
          if (hyp.domainVisibility === "Hidden") break;
          const number = entry.isUsed ? String(getHypNumber(entry)) : "_";
          parts.push(`$Dom(${number};${printExpr(counters, hyp.domain)})`);
          break;
        }
        case "Flex":
          break;
        case "Defn": {
          const definition = hyp.definition;
          if (definition.kind !== "Operator" || !entry.isUsed) break;
          const number = getHypNumber(entry);
          parts.push(
            hyp.visibility === "Hidden"
              ? `$Def(${number},${isConstantDefinition(definition.body, () => getScope(index)) ? 0 : 3})`
              : `$Def(${number};${printExpr(counters, definition.body)})`,
          );
          break;
        }
        case "Fact": {
          if (hyp.visibility === "Hidden") break;
          parts.push(`$Fact(${printExpr(counters, hyp.expression)},${hyp.time.toLowerCase()})`);
          break;
        }
      }
    }
    return parts.join("");
  };

  return printSequent(sequent);
};

export const getFingerprint = (sequent: Sequent) => getMd5(getFingerprintText(sequent));
