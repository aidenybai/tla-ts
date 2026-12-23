import {
  getExceptAtExpression,
  type Definition,
  type Expression,
  type OperatorDefinition,
} from "../../ast";
import { TlaEvaluationError } from "../../errors";
import { bindValue, evaluate, type Scope } from "../../evaluate";
import {
  getSequenceElements,
  applyFunction,
  getSortedFiniteElements,
  type Value,
} from "../../values";
import { getProperties } from "./proof-arrays";
import { getPatternNames, mapChildren, mapExpression } from "./proof-expressions";
import { expandParts, type LiftedOperator } from "./proof-lift";
import { printExpression } from "./proof-slice";
import { getSymbolic, getTruth, hasSymbols, isSameValue, startPath } from "./proof-symbols";
import {
  getTerm,
  HEAP_FIELDS,
  hasStateOrHeap,
  isClosedTerm,
  isFunction,
  isHeap,
  isHeapPart,
  isState,
  type Terms,
} from "./proof-terms";
import type { TracedCall, TracedPath, Tracer } from "./proof-trace";

/** A function, set or sequence that the body of a call builds or reads, with the value it has. */
export interface Computed {
  text: string;
  value: Value;
  /** Whether text mentions no symbol, so that check() can evaluate it. */
  isClosed: boolean;
  /** The part of the lifted operator that text applies, where it applies one. */
  part: OperatorDefinition | undefined;
  /** The calls that each element takes, where the part builds a sequence. */
  taken: readonly (readonly TracedCall[])[];
  /** Whether text reads an entry of a function that a term names. */
  isRead: boolean;
  /** The named properties of a symbolic array before and after text, where text updates one of them. */
  named: NamedUpdate | undefined;
  /** Whether text only builds or reads a function, at keys that hold no symbol. */
  isPlain: boolean;
  /** The operator that text applies, where it applies one, and the values of its arguments. */
  operator: string | undefined;
  operands: readonly Value[];
}

interface NamedUpdate {
  before: Value;
  after: Value;
}

/** What the body of a call computes on the way to its result. */
export interface Replay {
  /** Each value that the body builds or reads, inner ones first. */
  computed: Computed[];
  /** The functions that the body compares with others, by term. */
  compared: Set<string>;
  /** Whether the body compares or counts with a symbol, so that a proof of its result needs the symbol's range. */
  isComparing: boolean;
}

/** Where the values of a call's body come from. */
export interface ComputedOptions {
  tracer: Tracer;
  path: TracedPath;
  definitions: ReadonlyMap<string, Definition>;
  terms: Terms;
}

interface ComputedContext extends ComputedOptions {
  parts: LiftedOperator["parts"];
  computed: Map<string, Computed>;
  compared: Set<string>;
  isComparing: boolean;
}

interface Frame {
  scope: Scope | undefined;
  lets: ReadonlyMap<string, () => void>;
}

const COMPUTING_OPERATORS = new Set([
  "@@",
  ":>",
  "\\o",
  "\\cup",
  "\\union",
  "\\cap",
  "\\intersect",
  "\\",
  "Append",
  "Len",
  "Tail",
  "SubSeq",
  "SelectSeq",
  "DOMAIN",
  "..",
  "ToString",
]);
const EQUALITY_OPERATORS = new Set(["=", "#", "\\in", "\\notin"]);
const COUNTING_OPERATORS = new Set([
  ..."~ < > <= >= + - * .. \\div % \\leq \\geq".split(" "),
  "Len",
  "Append",
  "Tail",
  "SubSeq",
  "\\o",
]);
const ELEMENT_LIMIT = 12;
const DOMAIN_LIMIT = 4;
const EXCEPT_NAME = "jsPrevious";
const NAMED_FUNCTION = /^Js/;
const NAMED_RECORD = /^JsV\d+$/;

const getValue = (
  expression: Expression,
  scope: Scope | undefined,
  context: ComputedContext,
): Value => {
  const environment = context.tracer.environment;
  const names = new Set<string>();
  for (let node = scope; node !== undefined; node = node.parent) names.add(node.name);
  const getKey = (name: string) =>
    names.has(name) ? name : (environment.rootKeys.get(name) ?? name);
  return evaluate(
    mapExpression(expandParts(expression, context.parts), (inner) => {
      if (inner.kind === "Identifier") return { ...inner, name: getKey(inner.name) };
      return inner.kind === "Apply" || inner.kind === "OperatorReference"
        ? { ...inner, operator: getKey(inner.operator) }
        : inner;
    }),
    { environment, scope, state: undefined, next: undefined },
  );
};

const getDefinedValue = (
  expression: Expression,
  scope: Scope | undefined,
  context: ComputedContext,
) => {
  try {
    return getValue(expression, scope, context);
  } catch (error) {
    if (!(error instanceof TlaEvaluationError)) throw error;
    return undefined;
  }
};

const isUpdatingFunction = (expression: Extract<Expression, { kind: "Except" }>) =>
  expression.updates.some((update) => update.path.some((step) => step.kind === "Index"));

const getKeptState = (
  expression: Expression,
  scope: Scope | undefined,
  context: ComputedContext,
) => {
  if (expression.kind !== "Except") return undefined;
  const previous = getValue(expression.function, scope, context);
  if (!isFunction(previous) || !isState(previous, context.terms.base)) return undefined;
  const updated = getValue(expression, scope, context);
  const getHeapTerm = (state: Value, field: string) =>
    context.terms.heaps.get(applyFunction(state, field))?.term;
  return isSameValue(context.tracer.symbols, updated, previous) &&
    HEAP_FIELDS.every((field) => getHeapTerm(updated, field) === getHeapTerm(previous, field))
    ? previous
    : undefined;
};

const isOperatorArgument = (argument: Expression, definitions: ReadonlyMap<string, Definition>) => {
  if (argument.kind === "Lambda" || argument.kind === "OperatorReference") return true;
  if (argument.kind !== "Identifier") return false;
  const definition = definitions.get(argument.name);
  return definition?.kind === "Operator" && definition.params.length > 0;
};

const getTaken = (
  part: OperatorDefinition | undefined,
  args: readonly Value[],
  value: Value,
  context: ComputedContext,
) => {
  const taken = context.tracer.taken;
  const body = part?.body;
  const elements = getSequenceElements(value);
  if (part === undefined || body?.kind !== "FunctionConstruction" || elements === undefined) {
    return [];
  }
  const scope = part.params.reduce<Scope | undefined>(
    (inner, param, index) => bindValue(inner, param.name, args[index]),
    undefined,
  );
  const names = getPatternNames(body.bounds[0].pattern);
  return elements.map((_element, index) => {
    taken.clear();
    getValue(body.body, bindValue(scope, names[0], index + 1), context);
    return [...taken];
  });
};

const addComputed = (
  expression: Expression,
  scope: Scope | undefined,
  context: ComputedContext,
) => {
  const terms = context.terms;
  const kept = getKeptState(expression, scope, context);
  const value = kept ?? getValue(expression, scope, context);
  const part = context.parts.get(
    expression.kind === "Apply"
      ? expression.operator
      : expression.kind === "Identifier"
        ? expression.name
        : "",
  );
  const isWritten =
    part === undefined
      ? kept !== undefined || !hasStateOrHeap(value, terms)
      : !isHeap(value) && !(isFunction(value) && isState(value, terms.base));
  if (!isWritten || isHeapPart(value, terms)) return;
  const read: Value[] = [value];
  const evaluateOperand = (operand: Expression): Expression => {
    if (isOperatorArgument(operand, context.definitions)) return operand;
    const inner = getValue(operand, scope, context);
    read.push(inner);
    return { kind: "Identifier", name: getTerm(inner, terms), location: expression.location };
  };
  const operands =
    expression.kind === "Except"
      ? {
          ...expression,
          function: evaluateOperand(expression.function),
          updates: expression.updates.map((update, index) => {
            const updated = bindValue(
              scope,
              EXCEPT_NAME,
              getValue(getExceptAtExpression(expression, index), scope, context),
            );
            const inner = getValue(replaceAt(update.value), updated, context);
            read.push(inner);
            return {
              ...update,
              path: update.path.map((step) =>
                step.kind === "Index" ? { ...step, args: step.args.map(evaluateOperand) } : step,
              ),
              value: {
                kind: "Identifier" as const,
                name: getTerm(inner, terms),
                location: expression.location,
              },
            };
          }),
        }
      : mapChildren(expression, evaluateOperand);
  const text = printExpression(operands);
  if (text.replaceAll(" ", "") === getTerm(value, terms).replaceAll(" ", "")) return;
  context.computed.set(text, {
    text,
    value,
    isClosed: read.every((inner) => isClosedTerm(inner, terms)),
    part,
    taken: getTaken(part, read.slice(1), value, context),
    isRead: expression.kind === "FunctionApplication",
    isPlain:
      expression.kind === "Except" ||
      expression.kind === "FunctionApplication" ||
      (expression.kind === "Apply" && expression.operator === "DOMAIN"),
    named: expression.kind === "Except" ? getNamedUpdate(read[1], value, terms) : undefined,
    operator: expression.kind === "Apply" ? expression.operator : undefined,
    operands: read.slice(1),
  });
};

const addMembership = (
  expression: Extract<Expression, { kind: "Apply" }>,
  scope: Scope | undefined,
  context: ComputedContext,
) => {
  const [element, set] = expression.args;
  if (expression.operator !== "\\in" || set.kind !== "Apply" || set.operator !== "DOMAIN") {
    return false;
  }
  const term = getFunctionTerm(set.args[0], scope, context);
  const [key, domain] = [element, set].map((operand) => getValue(operand, scope, context));
  const isLarge =
    typeof domain === "object" && domain.kind === "Set" && domain.elements.length > DOMAIN_LIMIT;
  if (!NAMED_FUNCTION.test(term) || !isLarge || !isClosedTerm(key, context.terms)) return false;
  const text = `(${getTerm(key, context.terms)} \\in DOMAIN ${term})`;
  context.computed.set(text, {
    text,
    value: getValue(expression, scope, context),
    isClosed: isClosedTerm(getValue(set.args[0], scope, context), context.terms),
    part: undefined,
    isRead: false,
    isPlain: true,
    taken: [],
    named: undefined,
    operator: expression.operator,
    operands: [key, domain],
  });
  return true;
};

const getNamedUpdate = (before: Value, after: Value, terms: Terms) => {
  const properties = getProperties(terms.symbols, before);
  const updated = getProperties(terms.symbols, after);
  return properties === undefined || updated === undefined
    ? undefined
    : { before: properties.named, after: updated.named };
};

const replaceAt = (expression: Expression): Expression =>
  mapExpression(expression, (inner) =>
    inner.kind === "ExceptAt"
      ? { kind: "Identifier", name: EXCEPT_NAME, location: inner.location }
      : inner,
  );

const collectElements = (
  set: Expression,
  names: readonly string[],
  body: Expression,
  frame: Frame,
  context: ComputedContext,
  isLast: (value: Value) => boolean,
) => {
  if (names.length !== 1) return;
  const elements = getSortedFiniteElements(getValue(set, frame.scope, context));
  if (elements.length > ELEMENT_LIMIT) return;
  for (const element of elements) {
    const scope = bindValue(frame.scope, names[0], element);
    collect(body, { ...frame, scope }, context);
    if (isLast(getValue(body, scope, context))) return;
  }
};

const bindDefinitions = (
  definitions: Extract<Expression, { kind: "Let" }>["definitions"],
  frame: Frame,
  context: ComputedContext,
) => {
  let inner = frame;
  for (const definition of definitions) {
    if (definition.kind === "Function" || definition.params.length > 0) return undefined;
    const outer = inner;
    const value = getDefinedValue(definition.body, outer.scope, context);
    if (value === undefined) continue;
    inner = {
      scope: bindValue(outer.scope, definition.name, value),
      lets: new Map(outer.lets).set(definition.name, () =>
        collect(definition.body, outer, context),
      ),
    };
  }
  return inner;
};

const collectPremise = (premise: Expression, frame: Frame, context: ComputedContext): void => {
  if (premise.kind === "Let") {
    const inner = bindDefinitions(premise.definitions, frame, context);
    if (inner !== undefined) collectPremise(premise.body, inner, context);
    return;
  }
  if (premise.kind === "And") {
    for (const operand of premise.operands) collectPremise(operand, frame, context);
    return;
  }
  if (premise.kind !== "Apply" || premise.operator !== "=>") return;
  const [condition, consequent] = premise.args;
  collect(condition, frame, context);
  const isHeld = getValue(condition, frame.scope, context);
  if (getTruth(context.tracer.symbols, isHeld, "a condition")) {
    collectPremise(consequent, frame, context);
  }
};

const collect = (expression: Expression, frame: Frame, context: ComputedContext): void => {
  const scope = frame.scope;
  const isTrue = (condition: Expression) => {
    const value = getValue(condition, scope, context);
    context.isComparing ||= typeof value !== "boolean";
    return getTruth(context.tracer.symbols, value, "a condition");
  };
  const visit = (inner: Expression) => {
    collect(inner, frame, context);
    return inner;
  };
  const visitElements = (set: Expression, names: readonly string[], body: Expression) =>
    collectElements(set, names, body, frame, context, () => false);
  switch (expression.kind) {
    case "If":
      visit(expression.condition);
      visit(isTrue(expression.condition) ? expression.consequent : expression.alternative);
      return;
    case "Case":
      for (const arm of expression.arms) {
        visit(arm.condition);
        if (!isTrue(arm.condition)) continue;
        visit(arm.body);
        return;
      }
      if (expression.other !== undefined) visit(expression.other);
      return;
    case "And":
    case "Or":
      for (const operand of expression.operands) {
        visit(operand);
        if (isTrue(operand) === (expression.kind === "Or")) return;
      }
      return;
    case "Let": {
      const inner = bindDefinitions(expression.definitions, frame, context);
      if (inner !== undefined) collect(expression.body, inner, context);
      return;
    }
    case "SetFilter":
      visitElements(
        expression.bound.set,
        getPatternNames(expression.bound.pattern),
        expression.predicate,
      );
      return;
    case "SetMap":
    case "FunctionConstruction": {
      const bound = expression.bounds[0];
      if (expression.bounds.length > 1) return;
      visitElements(
        bound.set,
        getPatternNames(bound.pattern),
        expression.kind === "SetMap" ? expression.expression : expression.body,
      );
      return;
    }
    case "Forall":
    case "Exists": {
      const bound = expression.bounds[0];
      visit(bound.set);
      if (expression.bounds.length > 1) return;
      collectElements(
        bound.set,
        getPatternNames(bound.pattern),
        expression.body,
        frame,
        context,
        (value) =>
          getTruth(context.tracer.symbols, value, "a condition") === (expression.kind === "Exists"),
      );
      return;
    }
    case "Choose":
      if (expression.set !== undefined) {
        visitElements(expression.set, getPatternNames(expression.pattern), expression.body);
      }
      return;
    case "UnboundedQuantifier":
    case "Lambda":
      return;
    case "Except":
      visit(expression.function);
      for (const [index, update] of expression.updates.entries()) {
        const previous = getValue(getExceptAtExpression(expression, index), scope, context);
        collect(
          replaceAt(update.value),
          { ...frame, scope: bindValue(scope, EXCEPT_NAME, previous) },
          context,
        );
      }
      if (
        isUpdatingFunction(expression) ||
        getKeptState(expression, scope, context) !== undefined
      ) {
        addComputed(expression, scope, context);
      }
      return;
    case "FunctionApplication":
      mapChildren(expression, visit);
      if (NAMED_FUNCTION.test(getFunctionTerm(expression.function, scope, context))) {
        addComputed(expression, scope, context);
      }
      return;
    case "FieldAccess": {
      visit(expression.record);
      const record = getFunctionTerm(expression.record, scope, context);
      const isNamed = NAMED_RECORD.test(record) || record.startsWith(`${context.terms.baseTerm}.`);
      if (isNamed) addComputed(expression, scope, context);
      return;
    }
    case "Identifier":
    case "Apply": {
      const args = expression.kind === "Apply" ? expression.args : [];
      const operator = expression.kind === "Apply" ? expression.operator : expression.name;
      frame.lets.get(operator)?.();
      const part = context.parts.get(operator);
      const isReadingHeap = () =>
        args.some(
          (argument) =>
            !isOperatorArgument(argument, context.definitions) &&
            isHeapPart(getValue(argument, scope, context), context.terms),
        );
      if (part !== undefined) {
        for (const argument of args) visit(argument);
        if (isReadingHeap()) return;
        collect(
          part.body,
          {
            scope: part.params.reduce<Scope | undefined>(
              (inner, param, index) =>
                bindValue(inner, param.name, getValue(args[index], scope, context)),
              undefined,
            ),
            lets: new Map(),
          },
          context,
        );
        addComputed(expression, scope, context);
        return;
      }
      if (expression.kind === "Apply" && addMembership(expression, scope, context)) return;
      mapChildren(expression, visit);
      if (args.some((argument) => argument.kind === "Lambda")) return;
      if (operator === "=" || operator === "#") addCompared(args, scope, context);
      context.isComparing ||=
        (EQUALITY_OPERATORS.has(operator) &&
          args.some((inner) =>
            hasSymbols(context.tracer.symbols, getValue(inner, scope, context)),
          )) ||
        (COUNTING_OPERATORS.has(operator) &&
          args.some(
            (inner) =>
              getSymbolic(context.tracer.symbols, getValue(inner, scope, context)) !== undefined,
          ));
      if (operator === "DOMAIN" && getFunctionTerm(args[0], scope, context) === "") return;
      if (COMPUTING_OPERATORS.has(operator) && !isReadingHeap())
        addComputed(expression, scope, context);
      return;
    }
    default:
      mapChildren(expression, visit);
  }
};

const getFunctionTerm = (
  expression: Expression,
  scope: Scope | undefined,
  context: ComputedContext,
) => {
  const value = getValue(expression, scope, context);
  return hasStateOrHeap(value, context.terms) || isHeapPart(value, context.terms)
    ? ""
    : getTerm(value, context.terms);
};

const addCompared = (
  args: readonly Expression[],
  scope: Scope | undefined,
  context: ComputedContext,
) => {
  const [left, right] = args.map((argument) => getFunctionTerm(argument, scope, context));
  if (left !== right) for (const term of [left, right]) context.compared.add(term);
};

const replay = (
  call: TracedCall,
  calls: readonly TracedCall[],
  parts: ReadonlyMap<string, OperatorDefinition>,
  options: ComputedOptions,
  collectAll: (frame: Frame, context: ComputedContext) => void,
): Replay => {
  const definition = options.definitions.get(call.operator);
  if (definition?.kind !== "Operator") {
    return { computed: [], compared: new Set(), isComparing: true };
  }
  const tracer = options.tracer;
  const context: ComputedContext = {
    ...options,
    parts,
    computed: new Map(),
    compared: new Set(),
    isComparing: false,
  };
  startPath(tracer.symbols, [], options.path.intervals, options.path.known);
  tracer.symbols.taken = [...options.path.decisions];
  tracer.replayed.length = 0;
  tracer.replayed.push(...calls);
  const scope = definition.params.reduce<Scope | undefined>(
    (outer, param, index) => bindValue(outer, param.name, call.args[index]),
    undefined,
  );
  collectAll({ scope, lets: new Map() }, context);
  return {
    computed: [...context.computed.values()],
    compared: context.compared,
    isComparing: context.isComparing,
  };
};

/** What call's body, lifted where it builds something, builds and reads on the way to its result. */
export const replayCall = (
  call: TracedCall,
  calls: readonly TracedCall[],
  lifted: LiftedOperator | undefined,
  options: ComputedOptions,
) =>
  replay(call, calls, lifted?.parts ?? new Map(), options, (frame, context) => {
    const definition = options.definitions.get(call.operator);
    const body = lifted?.body ?? (definition?.kind === "Operator" ? definition.body : undefined);
    if (body !== undefined) collect(body, frame, context);
  });

/** What the conditions of call's recursion build and read, where premise says when that recursion finishes. */
export const replayPremise = (
  call: TracedCall,
  calls: readonly TracedCall[],
  premise: Expression,
  options: ComputedOptions,
) =>
  replay(call, calls, new Map(), options, (frame, context) =>
    collectPremise(premise, frame, context),
  );
