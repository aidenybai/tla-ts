import {
  getChildren,
  getReferencedName,
  isAssumeProve,
  isLocallyResolved,
  isRecursiveConstruction,
  type Definition,
  type Expression,
} from "./ast";
import { isNonconstant, isTlcEvalReached } from "./dependencies";
import { getKeyName } from "./resolve";
import {
  bindValue,
  expectBooleanBody,
  expectImplication,
  isEquivalent,
  negate,
  findGlobalName,
  createConditionError,
  createJunctionError,
  createNoChoiceError,
  expectFilterPredicate,
  getChoiceElements,
  getFunctionBuilder,
  getLazyFilter,
  isKeptLazy,
  isUniformPredicate,
  getDomainOperator,
  getSubsetOperator,
  getEvaluator,
  getFieldSelector,
  getMissingArgumentDescriber,
  getQuantifierElements,
  isValueArgument,
  keepLazy,
  resolveGlobalOperator,
  expectFunction,
  toEmptyContext,
  toKeepLazyContext,
  toNextContext,
  createUnassignedError,
  getSortedFields,
  getUnchangedVariables,
  hasDuplicateFields,
  readBinding,
  createCompiledThunk,
  getDetachedContext,
  getLazyArgument,
  getOperatorCode,
  getStartupValue,
  getCalledBody,
  createCaseConditionError,
  createCaseExhaustedError,
  warnExceptMissed,
  isRuntimeBody,
  createTailCallOverflow,
  TAIL_CALL_LIMIT,
  type ArgumentBinding,
  type Closure,
  type Context,
  type Environment,
  type Evaluator,
  type OperatorHead,
} from "./evaluate";
import {
  addBoundedElement,
  applyFunction,
  createConstructedFunction,
  createEnumeratedSet,
  createNormalizedSet,
  createSortedRecord,
  createTuple,
  createWrittenRecord,
  getCardinality,
  getFunctionDomain,
  isElementOf,
  isBeyondSetBound,
  isEqualLikeTlc,
  isReducibleSet,
  isTlcInteger,
  toFiniteSet,
  updateFunction,
  type Value,
} from "./values";

interface Frame {
  context: string;
  state: string;
  next: string;
  isPrimed: boolean;
  locals: Map<string, string>;
  bindings: Map<string, string>;
  substitutions: Map<string, Substitution>;
  isDetached: boolean;
}

interface Substitution {
  argument: Expression;
  frame: Frame;
}

interface Generator {
  environment: Environment;
  references: unknown[];
  helpers: string[];
  counter: number;
  hasEmptied: boolean;
  isUnsupported: boolean;
  inlined: Expression[];
}

const GENERATED_KINDS = new Set([
  "Apply",
  "And",
  "Or",
  "If",
  "FunctionApplication",
  "FieldAccess",
  "Record",
  "Tuple",
  "SetEnumeration",
  "Prime",
  "Unchanged",
  "Forall",
  "Exists",
  "Choose",
  "SetFilter",
  "FunctionConstruction",
]);

const createGeneratedHelpers = () => ({
  implication: expectImplication,
  negate,
  equivalent: isEquivalent,
  body: expectBooleanBody,
  condition: (value: Value, expression: Expression) => {
    if (typeof value !== "boolean") throw createConditionError(expression, value);
    return value;
  },
  junct: (value: Value, expression: Expression & { kind: "And" | "Or" }, index: number) => {
    if (typeof value !== "boolean") throw createJunctionError(expression, index, value);
    return value;
  },
  apply: applyFunction,
  expectFunction,
  tuple: createTuple,
  set: createEnumeratedSet,
  // x \in S, or x \notin S where isNegated, for S an enumeration of strings, which holds a string x
  // where it's one of them, without making S, and of any other x is what the set tells.
  inStrings: (value: Value, strings: string[], isNegated: boolean) =>
    (typeof value === "string"
      ? strings.includes(value)
      : isElementOf(value, createEnumeratedSet([...strings]))) !== isNegated,
  record: createSortedRecord,
  writtenRecord: createWrittenRecord,
  equal: isEqualLikeTlc,
  enumerate: getQuantifierElements,
  choiceElements: getChoiceElements,
  noChoice: (expression: Expression & { kind: "Choose" }): never => {
    throw createNoChoiceError(expression);
  },
  filterPredicate: expectFilterPredicate,
  isReducible: isReducibleSet,
  finiteElements: (set: Value) => toFiniteSet(set).elements,
  addBounded: addBoundedElement,
  normalizedSet: createNormalizedSet,
  isBeyondBound: isBeyondSetBound,
  cardinality: getCardinality,
  functionDomain: getFunctionDomain,
  constructedFunction: createConstructedFunction,
  unassigned: (name: string, expression: Expression): never => {
    throw createUnassignedError(name, expression);
  },
  prime: toNextContext,
  keepLazyContext: toKeepLazyContext,
  read: readBinding,
  lazyArgument: getLazyArgument,
  thunk: createCompiledThunk,
  detached: getDetachedContext,
  valueBinding: (value: Value): ArgumentBinding => ({
    kind: "Value",
    value,
    argument: undefined,
    isSelf: false,
  }),
  fieldBinding: (value: Value, field: string): ArgumentBinding | undefined => {
    if (
      typeof value !== "object" ||
      value.kind !== "Function" ||
      value.functionClass !== "record"
    ) {
      return undefined;
    }
    const index = value.domain.indexOf(field);
    return index === -1
      ? undefined
      : { kind: "Value", value: value.range[index], argument: undefined, isSelf: false };
  },
  caseCondition: (value: Value, condition: Expression) => {
    if (typeof value !== "boolean") throw createCaseConditionError(condition, value);
    return value;
  },
  caseExhausted: (expression: Expression): never => {
    throw createCaseExhaustedError(expression);
  },
  update: updateFunction,
  exceptMissed: warnExceptMissed,
  overflow: (): never => {
    throw createTailCallOverflow();
  },
  extend: (context: Context, names: string[], values: Value[]): Context => ({
    environment: context.environment,
    scope: names.reduce(
      (scope, name, index) => bindValue(scope, name, values[index]),
      context.scope,
    ),
    state: context.state,
    next: context.next,
    isKeepLazy: context.isKeepLazy,
    isPrimed: context.isPrimed,
  }),
});

let generatedHelpers: ReturnType<typeof createGeneratedHelpers> | undefined;

let isCodeGenerationAllowed: boolean | undefined;

// Hosts such as Cloudflare Workers, or a page whose CSP lacks 'unsafe-eval', throw an EvalError.
// The most values a generated function takes as its parameters, which the call that makes it
// spreads on the stack: far below the 65,534 that a function can take.
const MAX_PARAMETERS = 10_000;

const getIsCodeGenerationAllowed = () => {
  try {
    return Boolean(new Function(""));
  } catch (error) {
    if (error instanceof EvalError) return false;
    throw error;
  }
};

const addReference = (generator: Generator, value: unknown) => {
  generator.references.push(value);
  return `reference${generator.references.length - 1}`;
};

const createLocal = (generator: Generator) => `local${generator.counter++}`;

const getFreeNames = (expression: Expression, names = new Set<string>()) => {
  const name = expression.kind === "ExceptAt" ? "@" : getReferencedName(expression);
  if (name !== undefined) names.add(name);
  if (expression.kind !== "Selection") {
    getChildren(expression).forEach((child) => getFreeNames(child, names));
  }
  return names;
};

const getDelegateContext = (generator: Generator, expression: Expression, frame: Frame) => {
  if (frame.locals.size === 0 && !frame.isDetached) return frame.context;
  // TLC caches a constant TLCEval only where no name is bound, so a delegate that reaches one sees every local.
  const isEveryLocalCaptured = isTlcEvalReached(expression, generator.environment);
  const freeNames = getFreeNames(expression);
  const isCaptured = (entry: [string, unknown]) => isEveryLocalCaptured || freeNames.has(entry[0]);
  const captured = [...frame.locals].filter(isCaptured);
  if (frame.isDetached) {
    const bound = [
      ...[...frame.bindings].filter(isCaptured),
      ...[...frame.substitutions]
        .filter(isCaptured)
        .map((entry): [string, string] => [
          entry[0],
          generateArgumentBinding(generator, entry[1].argument, entry[1].frame),
        ]),
    ];
    const boundNames = addReference(
      generator,
      bound.map((entry) => entry[0]),
    );
    const valueNames = addReference(
      generator,
      captured.map((entry) => entry[0]),
    );
    return `detached(${frame.context}, ${boundNames}, [${bound.map((entry) => entry[1]).join(", ")}], ${valueNames}, [${captured.map((entry) => entry[1]).join(", ")}])`;
  }
  if (captured.length === 0) return frame.context;
  const names = addReference(
    generator,
    captured.map((entry) => entry[0]),
  );
  return `extend(${frame.context}, ${names}, [${captured.map((entry) => entry[1]).join(", ")}])`;
};

const generateDelegate = (generator: Generator, expression: Expression, frame: Frame) =>
  `${addReference(generator, getEvaluator(expression, generator.environment))}(${getDelegateContext(generator, expression, frame)})`;

const generateHelper = (
  generator: Generator,
  frame: Frame,
  build: (bodyFrame: Frame) => string,
) => {
  const name = `helper${generator.counter++}`;
  const outerLocals = [...frame.locals.values(), ...frame.bindings.values()];
  const bodyFrame = {
    context: "context",
    state: "state",
    next: "next",
    isPrimed: false,
    locals: new Map(frame.locals),
    bindings: new Map(frame.bindings),
    substitutions: frame.substitutions,
    isDetached: frame.isDetached,
  };
  const parameters = outerLocals.map((local) => `, ${local}`).join("");
  const hasOuterEmptied = generator.hasEmptied;
  generator.hasEmptied = false;
  const body = build(bodyFrame);
  generator.helpers.push(
    `function ${name}(context, state, next${parameters}) { let primed;${generator.hasEmptied ? " let emptied;" : ""} let applied; ${body} }`,
  );
  generator.hasEmptied = hasOuterEmptied;
  return `${name}(${frame.context}, ${frame.state}, ${frame.isPrimed ? "undefined" : frame.next}${parameters})`;
};

const generateLoop = (generator: Generator, list: string, element: string, code: string) => {
  const position = createLocal(generator);
  const low = createLocal(generator);
  const size = createLocal(generator);
  return `for (let ${position} = 0, ${low} = ${list}.low, ${size} = ${low} === undefined ? ${list}.length : ${list}.high - ${low} + 1; ${position} < ${size}; ${position}++) { const ${element} = ${low} === undefined ? ${list}[${position}] : ${low} + ${position}; ${code} }`;
};

const generateQuantifier = (
  generator: Generator,
  expression: Expression & { kind: "Forall" | "Exists" },
  frame: Frame,
) => {
  const isForall = expression.kind === "Forall";
  return generateHelper(generator, frame, (bodyFrame) => {
    const lists = expression.bounds.map(() => createLocal(generator));
    const declarations = expression.bounds.map((bound, index) =>
      index > 0 && expression.bounds[index - 1].set === bound.set
        ? `const ${lists[index]} = ${lists[index - 1]};`
        : `const ${lists[index]} = enumerate(${generateExpression(generator, bound.set, bodyFrame)}, ${addReference(generator, bound.set)}, ${JSON.stringify(generator.environment.runtime.version)});`,
    );
    const elements = expression.bounds.map((bound) => {
      const local = createLocal(generator);
      if (bound.pattern.kind === "Name") bodyFrame.locals.set(bound.pattern.name, local);
      return local;
    });
    const test = `if (body(${generateExpression(generator, expression.body, bodyFrame)}, ${addReference(generator, expression)}) !== ${isForall}) return ${!isForall};`;
    const loops = elements.reduce(
      (code, element, index) => generateLoop(generator, lists[index], element, code),
      test,
    );
    return `${declarations.join(" ")} ${loops} return ${isForall};`;
  });
};

const generateChoose = (
  generator: Generator,
  expression: Expression & { kind: "Choose" },
  set: Expression,
  name: string,
  frame: Frame,
) =>
  generateHelper(generator, frame, (bodyFrame) => {
    const list = createLocal(generator);
    const element = createLocal(generator);
    const node = addReference(generator, expression);
    const elements = `choiceElements(${generateExpression(generator, set, bodyFrame)}, ${node}, ${addReference(generator, set)}, ${JSON.stringify(generator.environment.runtime.version)})`;
    bodyFrame.locals.set(name, element);
    const stop = isUniformPredicate(expression.pattern, expression.body, generator.environment)
      ? " else break;"
      : "";
    const test = `if (body(${generateExpression(generator, expression.body, bodyFrame)}, ${node})) return ${element};${stop}`;
    return `const ${list} = ${elements}; ${generateLoop(generator, list, element, test)} return noChoice(${node});`;
  });

const generateSetFilter = (
  generator: Generator,
  expression: Expression & { kind: "SetFilter" },
  name: string,
  frame: Frame,
) =>
  generateHelper(generator, frame, (bodyFrame) => {
    const base = createLocal(generator);
    const list = createLocal(generator);
    const kept = createLocal(generator);
    const element = createLocal(generator);
    const node = addReference(generator, expression);
    const filterLazily = addReference(generator, getLazyFilter(expression, generator.environment));
    const lazy = `if (!isReducible(${base})) return ${filterLazily}(${base}, ${getDelegateContext(generator, expression, bodyFrame)});`;
    const set = generateExpression(generator, expression.bound.set, bodyFrame);
    bodyFrame.locals.set(name, element);
    const stop = isUniformPredicate(
      expression.bound.pattern,
      expression.predicate,
      generator.environment,
    )
      ? " else break;"
      : "";
    const test = `if (filterPredicate(${generateExpression(generator, expression.predicate, bodyFrame)}, ${node})) addBounded(${kept}, ${element});${stop}`;
    return `const ${base} = ${set}; ${lazy} const ${list} = ${base}.kind === "Interval" ? ${base} : finiteElements(${base}); const ${kept} = []; ${generateLoop(generator, list, element, test)} return normalizedSet(${kept});`;
  });

const generateFunctionConstruction = (
  generator: Generator,
  expression: Expression & { kind: "FunctionConstruction" },
  name: string,
  frame: Frame,
) =>
  generateHelper(generator, frame, (bodyFrame) => {
    const domain = createLocal(generator);
    const isBeyond = createLocal(generator);
    const keys = createLocal(generator);
    const values = createLocal(generator);
    const element = createLocal(generator);
    const value = createLocal(generator);
    const builder = addReference(generator, getFunctionBuilder(expression, generator.environment));
    const builtContext = getDelegateContext(generator, expression, bodyFrame);
    const built = `if (context.isKeepLazy || !isReducible(${domain})) return ${builder}.build(${domain}, ${builtContext});`;
    const set = generateExpression(generator, expression.bounds[0].set, bodyFrame);
    bodyFrame.locals.set(name, element);
    const store = `const ${value} = ${generateExpression(generator, expression.body, bodyFrame)}; if (!${isBeyond}) ${values}.push(${value});`;
    return `const ${domain} = ${set}; ${built} const ${isBeyond} = isBeyondBound(${domain}); const ${keys} = ${isBeyond} ? ${domain} : functionDomain(${domain}); if (${isBeyond}) cardinality(${domain}); const ${values} = []; ${generateLoop(generator, keys, element, store)} return ${isBeyond} ? ${builder}.createLazy(${domain}, ${builtContext}) : constructedFunction(${domain}, ${keys}, ${values});`;
  });

// The strings of a set enumeration of string literals, such as {"a", "b"}, or undefined for any
// other.
const getStringLiterals = (elements: Expression[]) =>
  elements.every((element) => element.kind === "String")
    ? elements.map((element) => (element.kind === "String" ? element.value : ""))
    : undefined;

const INLINED_KINDS = new Set([
  "Identifier",
  "Number",
  "String",
  "Record",
  "Tuple",
  "SetEnumeration",
  "FieldAccess",
  "If",
  "And",
  "Or",
  "Apply",
]);

const MAX_INLINED_SIZE = 40;

const MAX_INLINED_DEPTH = 4;

// TLC evaluates an argument's LazyValue at the body's one read of it, where its code can run in place.
const getInlinedSize = (body: Expression, params: Set<string>, reads: Set<string>): number => {
  if (!INLINED_KINDS.has(body.kind)) return Infinity;
  if (body.kind === "Identifier" && isLocallyResolved(body)) {
    if (!params.has(body.name) || reads.has(body.name)) return Infinity;
    reads.add(body.name);
  }
  const children = getChildren(body);
  let size = 1;
  for (let index = 0; index < children.length && size <= MAX_INLINED_SIZE; index++) {
    size += getInlinedSize(children[index], params, reads);
  }
  return size;
};

const isInlinedCall = (generator: Generator, closure: Closure, frame: Frame) =>
  frame.context === "context" &&
  !frame.isPrimed &&
  generator.inlined.length < MAX_INLINED_DEPTH &&
  !generator.inlined.includes(closure.body) &&
  !generator.environment.bodyValues.has(closure.body) &&
  getInlinedSize(closure.body, new Set(closure.params.map((param) => param.name)), new Set()) <=
    MAX_INLINED_SIZE &&
  !isNonconstant(closure.body, generator.environment);

const isDirectCall = (
  environment: Environment,
  expression: Expression & { kind: "Apply" },
  closure: Closure,
) =>
  !isAssumeProve(expression) &&
  closure.scope === undefined &&
  expression.args.length === closure.params.length &&
  closure.params.every((param) => param.arity === 0) &&
  getCalledBody(expression, closure.body, environment) === undefined;

// A name that an operator's body reads: one of its parameters, by index, or a LET definition, with
// the names that its body sees, and whether the evaluation read it yet.
interface HeadName {
  index: number | undefined;
  definition: { body: Expression; names: ReadonlyMap<string, HeadName> } | undefined;
  isRead: boolean;
}

interface HeadNameRead {
  name: HeadName;
  isKeptLazy: boolean;
  // How many reads of definitions the read is within.
  depth: number;
}

interface HeadWalk {
  environment: Environment;
  reads: HeadNameRead[];
  depth: number;
}

const NO_HEAD: OperatorHead = { reads: [], isTotal: false };

// Whether generated code evaluates what an expression reads first in the place of its thunks,
// which the differential mode turns off to compare a run with one that binds every argument and
// definition as a thunk (see scripts/test262.ts).
let isFirstReadPassed = true;

export const setFirstReadPassed = (isPassed: boolean) => {
  isFirstReadPassed = isPassed;
};

// Where generated code evaluates first reads: in JS.tla's specs, as neither a trace nor coverage,
// which read each evaluation, runs.
const isStrictEnvironment = (environment: Environment) =>
  isFirstReadPassed &&
  environment.runtimeModules.size > 0 &&
  !environment.callStack &&
  !environment.coverage;

// Whether a call passes an operator the values of its head's arguments: one of TLC's constant
// operators.
const isHeadCalled = (closure: Closure, environment: Environment) =>
  isStrictEnvironment(environment) &&
  closure.scope === undefined &&
  closure.params.every((param) => param.arity === 0) &&
  !isNonconstant(closure.body, environment);

// Walks the start of an expression's evaluation, as the interpreter and generated code both run it,
// recording the names that it reads, in order, before it does anything that can fail, and tells
// whether nothing that it does after them can fail. A first read of a LET definition evaluates the
// definition's body there, and a read kept lazy, as the function of an application is, keeps lazy
// the reads within it.
const walkHead = (
  expression: Expression,
  names: ReadonlyMap<string, HeadName>,
  walk: HeadWalk,
  isKeptLazy: boolean,
): boolean => {
  const environment = walk.environment;
  const walkEach = (expressions: Expression[], isLazy = isKeptLazy) =>
    expressions.every((child) => walkHead(child, names, walk, isLazy));
  switch (expression.kind) {
    case "Number":
      return isTlcInteger(expression.value);
    case "String":
      return true;
    case "Identifier": {
      if (environment.boundSubstitutions.references.has(expression)) return false;
      if (isLocallyResolved(expression)) {
        const name = names.get(expression.name);
        if (name === undefined || expression.resolution?.isSelf) return false;
        if (name.isRead) return true;
        name.isRead = true;
        walk.reads.push({ name, isKeptLazy, depth: walk.depth });
        if (name.definition === undefined) return true;
        walk.depth++;
        const isTotal = walkHead(name.definition.body, name.definition.names, walk, isKeptLazy);
        walk.depth--;
        return isTotal;
      }
      const global = findGlobalName(expression.name, environment);
      return (
        global?.kind === "Value" ||
        (global?.kind === "Definition" &&
          getCalledBody(expression, global.definition.body, environment) === undefined &&
          getStartupValue(global.definition, environment) !== undefined)
      );
    }
    case "Record":
      return (
        walkEach(expression.fields.map((field) => field.value)) &&
        !hasDuplicateFields(getSortedFields(expression.fields))
      );
    case "Tuple":
      return walkEach(expression.elements);
    case "SetEnumeration":
      // A set of more than one element compares its elements, which can fail.
      return walkEach(expression.elements) && expression.elements.length <= 1;
    case "FieldAccess":
      walkEach([expression.record]);
      return false;
    case "Except":
      walkEach([expression.function]);
      return false;
    case "FunctionApplication":
      if (walkEach([expression.function], true)) walkEach(expression.args);
      return false;
    case "If":
      walkEach([expression.condition]);
      return false;
    case "Case":
      walkEach(expression.arms.slice(0, 1).map((arm) => arm.condition));
      return false;
    case "And":
    case "Or":
      if (expression.operands.length === 0) return true;
      walkEach([expression.operands[0]]);
      return false;
    case "Let": {
      if (!isSupportedLet(expression, environment) || expression.instances?.length) return false;
      const scope = new Map(names);
      expression.definitions.forEach((definition) =>
        scope.set(definition.name, {
          index: undefined,
          definition: { body: definition.body, names: new Map(scope) },
          isRead: false,
        }),
      );
      return walkHead(expression.body, scope, walk, isKeptLazy);
    }
    case "Apply":
      return walkApplyHead(expression, names, walk, isKeptLazy);
    default:
      return false;
  }
};

const walkApplyHead = (
  expression: Expression & { kind: "Apply" },
  names: ReadonlyMap<string, HeadName>,
  walk: HeadWalk,
  isKeptLazy: boolean,
) => {
  const environment = walk.environment;
  const args = expression.args;
  if (isLocallyResolved(expression) || isAssumeProve(expression)) return false;
  if (
    expression.operator === "=>" ||
    expression.operator === "~" ||
    expression.operator === "<=>"
  ) {
    walkHead(args[0], names, walk, isKeptLazy);
    return false;
  }
  const callee = resolveGlobalOperator(expression.operator, environment);
  if (callee?.kind === "Closure") {
    if (!isDirectCall(environment, expression, callee) || !isHeadCalled(callee, environment)) {
      return false;
    }
    const head = getOperatorHead(callee, environment);
    return (
      head.reads.every((read) =>
        walkHead(args[read.index], names, walk, isKeptLazy || read.isKeptLazy),
      ) && head.isTotal
    );
  }
  if (callee?.kind !== "Builtin") return false;
  // A builtin that keeps its first argument lazy reads it first, kept lazy.
  if (callee.kept !== undefined && args.length === 2) {
    walkHead(args[0], names, walk, true);
    return false;
  }
  if (callee.isLazy || !args.every((arg) => isValueArgument(arg, environment))) return false;
  args.every((arg) => walkHead(arg, names, walk, isKeptLazy));
  return false;
};

// The arguments that an operator's body reads first (see OperatorHead). A recursive operator reads
// none of its own while its walk runs.
export const getOperatorHead = (closure: Closure, environment: Environment): OperatorHead => {
  const code = getOperatorCode(closure, environment);
  if (code.head !== undefined) return code.head;
  code.head = NO_HEAD;
  if (!isHeadCalled(closure, environment)) return code.head;
  const names = new Map(
    closure.params.map((param, index): [string, HeadName] => [
      param.name,
      { index, definition: undefined, isRead: false },
    ]),
  );
  const walk: HeadWalk = { environment, reads: [], depth: 0 };
  const isTotal = walkHead(closure.body, names, walk, false);
  code.head = {
    reads: walk.reads.flatMap((read) =>
      read.name.index === undefined
        ? []
        : [{ index: read.name.index, isKeptLazy: read.isKeptLazy }],
    ),
    isTotal,
  };
  return code.head;
};

const generateCompiledThunk = (generator: Generator, expression: Expression, frame: Frame) => {
  const hasOuterEmptied = generator.hasEmptied;
  generator.hasEmptied = false;
  const code = generateExpression(generator, expression, {
    context: "context",
    state: "state",
    next: "next",
    isPrimed: false,
    locals: frame.locals,
    bindings: frame.bindings,
    substitutions: frame.substitutions,
    isDetached: true,
  });
  const declarations = generator.hasEmptied ? " let emptied;" : "";
  generator.hasEmptied = hasOuterEmptied;
  return `thunk(${addReference(generator, expression)}, (context) => { const state = context.state; const next = context.next; let primed;${declarations} let applied; return ${code}; }, ${frame.context})`;
};

const generateArgumentBinding = (generator: Generator, argument: Expression, frame: Frame) => {
  if (argument.kind === "String" || (argument.kind === "Number" && isTlcInteger(argument.value))) {
    return addReference(generator, {
      kind: "Value",
      value: argument.value,
      argument,
      isSelf: false,
    });
  }
  if (argument.kind === "Identifier" && !argument.resolution?.isSelf) {
    const substitution = frame.substitutions.get(argument.name);
    if (substitution !== undefined && isLocallyResolved(argument)) {
      return generateArgumentBinding(generator, substitution.argument, substitution.frame);
    }
    const binding = frame.bindings.get(argument.name);
    if (binding !== undefined && isLocallyResolved(argument)) return binding;
    const local = frame.locals.get(argument.name);
    if (local !== undefined) return `valueBinding(${local})`;
    const environment = generator.environment;
    const substitute = environment.boundSubstitutions.references.get(argument);
    const global =
      isLocallyResolved(argument) || substitute !== undefined
        ? undefined
        : findGlobalName(argument.name, environment);
    // A definition that the check evaluated as it started has that value wherever it's read.
    const value =
      global?.kind === "Value"
        ? global.value
        : global?.kind === "Definition" &&
            isStrictEnvironment(environment) &&
            getCalledBody(argument, global.definition.body, environment) === undefined
          ? getStartupValue(global.definition, environment)
          : undefined;
    if (value !== undefined) {
      return addReference(generator, { kind: "Value", value, argument: undefined, isSelf: false });
    }
  }
  // A field of a record that a local holds is read without fail, so it's bound as a value, and of
  // any other value as a thunk, which fails as it's read.
  const record = argument.kind === "FieldAccess" ? argument.record : undefined;
  const local =
    record?.kind === "Identifier" &&
    !(frame.substitutions.has(record.name) && isLocallyResolved(record)) &&
    isStrictEnvironment(generator.environment)
      ? frame.locals.get(record.name)
      : undefined;
  if (argument.kind === "FieldAccess" && local !== undefined) {
    return `(fieldBinding(${local}, ${JSON.stringify(argument.field)}) ?? ${generateCompiledThunk(generator, argument, frame)})`;
  }
  return generateCompiledThunk(generator, argument, frame);
};

const generateApply = (
  generator: Generator,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
) => {
  const args = expression.args;
  if (expression.operator === "=>") {
    const left = generateExpression(generator, args[0], frame);
    const right = generateExpression(generator, args[1], frame);
    const reference = addReference(generator, expression);
    return `(implication(${left}, ${reference}, "P") ? implication(${right}, ${reference}, "Q") : true)`;
  }
  if (expression.operator === "~" && args.length === 1) {
    return `negate(${generateExpression(generator, args[0], frame)}, ${addReference(generator, expression)})`;
  }
  if (expression.operator === "<=>") {
    return `equivalent(${generateExpression(generator, args[0], frame)}, ${generateExpression(generator, args[1], frame)}, ${addReference(generator, expression)})`;
  }
  if (isLocallyResolved(expression)) return generateDelegate(generator, expression, frame);
  const builtin = resolveGlobalOperator(expression.operator, generator.environment);
  if (
    builtin?.kind === "Closure" &&
    frame.isDetached &&
    isDirectCall(generator.environment, expression, builtin)
  ) {
    if (isInlinedCall(generator, builtin, frame)) {
      generator.inlined.push(builtin.body);
      const body = generateExpression(generator, builtin.body, {
        context: frame.context,
        state: frame.state,
        next: frame.next,
        isPrimed: frame.isPrimed,
        locals: new Map(),
        bindings: new Map(),
        substitutions: new Map(
          builtin.params.map((param, index) => [param.name, { argument: args[index], frame }]),
        ),
        isDetached: true,
      });
      generator.inlined.pop();
      return body;
    }
    const environment = generator.environment;
    const code = addReference(generator, getOperatorCode(builtin, environment));
    // The call evaluates the arguments that the operator reads first as their thunks would, but
    // one that the operator reads kept lazy, where that could build a function another way.
    const reads = getOperatorHead(builtin, environment).reads;
    if (
      reads.length > 0 &&
      reads.every(
        (read) => !read.isKeptLazy || isConstructionFree(args[read.index], frame, environment),
      )
    ) {
      const values = reads.map((read) => generateExpression(generator, args[read.index], frame));
      const bindings = args.flatMap((arg, index) =>
        reads.some((read) => read.index === index)
          ? []
          : [generateArgumentBinding(generator, arg, frame)],
      );
      return `${code}.strict(${[frame.context, ...values, ...bindings].join(", ")})`;
    }
    const bindings = args.map((arg) => generateArgumentBinding(generator, arg, frame));
    return `${code}.call(${[frame.context, ...bindings].join(", ")})`;
  }
  if (builtin?.kind !== "Builtin") return generateDelegate(generator, expression, frame);
  if (builtin.kept !== undefined && args.length === 2) {
    const kept = addReference(generator, builtin.kept);
    const lazy = `lazyArgument(${addReference(generator, args[1])}, ${getDelegateContext(generator, args[1], frame)})`;
    return `(applied = ${generateKeptLazy(generator, args[0], frame)}, ${kept}.accepts(applied) ? ${kept}.evaluate(applied, ${generateKeptLazy(generator, args[1], frame)}, ${frame.context}) : ${addReference(generator, builtin)}.evaluate([applied, ${lazy}], ${frame.context}))`;
  }
  if (builtin.name === "DOMAIN") {
    const domain = addReference(generator, getDomainOperator(expression));
    return `${domain}(${generateExpression(generator, args[0], frame)})`;
  }
  if (builtin.name === "\\subseteq" && builtin.evaluateBinary && args.length === 2) {
    const subset = addReference(generator, getSubsetOperator(expression, builtin.evaluateBinary));
    return `${subset}(${generateExpression(generator, args[0], frame)}, ${generateExpression(generator, args[1], frame)})`;
  }
  const environment = generator.environment;
  if (builtin.evaluateUnary && args.length === 1 && isValueArgument(args[0], environment)) {
    const operation = addReference(generator, builtin.evaluateUnary);
    return `${operation}(${generateExpression(generator, args[0], frame)})`;
  }
  const strings =
    (builtin.name === "\\in" || builtin.name === "\\notin") &&
    args.length === 2 &&
    args[1].kind === "SetEnumeration" &&
    isValueArgument(args[0], environment)
      ? getStringLiterals(args[1].elements)
      : undefined;
  if (strings) {
    const isNegated = builtin.name === "\\notin";
    return `inStrings(${generateExpression(generator, args[0], frame)}, ${addReference(generator, strings)}, ${isNegated})`;
  }
  const isBinary =
    args.length === 2 &&
    isValueArgument(args[0], environment) &&
    isValueArgument(args[1], environment);
  if (builtin.evaluateBinary && isBinary) {
    const operation = addReference(generator, builtin.evaluateBinary);
    return `${operation}(${generateExpression(generator, args[0], frame)}, ${generateExpression(generator, args[1], frame)})`;
  }
  if (
    !builtin.isLazy &&
    args.every((arg) => arg.kind === "Lambda" || isGeneratedValue(arg, frame, environment))
  ) {
    return `${addReference(generator, builtin)}.evaluate([${args.map((arg) => (arg.kind === "Lambda" ? generateLambda(generator, arg, frame) : generateExpression(generator, arg, frame))).join(", ")}], ${frame.context})`;
  }
  return generateDelegate(generator, expression, frame);
};

const generateLambda = (
  generator: Generator,
  lambda: Expression & { kind: "Lambda" },
  frame: Frame,
) => {
  const values = createLocal(generator);
  const lambdaFrame = { ...frame, locals: new Map(frame.locals) };
  const declarations = lambda.params.map((param, index) => {
    const local = createLocal(generator);
    lambdaFrame.locals.set(param, local);
    return `const ${local} = ${values}[${index}];`;
  });
  const call = generateHelper(
    generator,
    lambdaFrame,
    (bodyFrame) => `return ${generateExpression(generator, lambda.body, bodyFrame)};`,
  );
  return `{ kind: "Operator", name: "LAMBDA", arity: ${lambda.params.length}, call: (${values}) => { ${declarations.join(" ")} return ${call}; } }`;
};

const isGeneratedValue = (argument: Expression, frame: Frame, environment: Environment) =>
  isValueArgument(argument, environment) &&
  (argument.kind !== "Identifier" ||
    !isLocallyResolved(argument) ||
    frame.locals.has(argument.name) ||
    frame.bindings.has(argument.name) ||
    frame.substitutions.has(argument.name));

const isConstructionFree = (
  expression: Expression,
  frame: Frame,
  environment: Environment,
): boolean => {
  switch (expression.kind) {
    case "Identifier": {
      if (frame.locals.has(expression.name)) return true;
      if (isLocallyResolved(expression)) return false;
      const global = findGlobalName(expression.name, environment);
      return global?.kind === "Variable" || global?.kind === "Value";
    }
    case "Prime":
      return isConstructionFree(expression.expression, frame, environment);
    case "FieldAccess":
      return isConstructionFree(expression.record, frame, environment);
    case "FunctionApplication":
      return [expression.function, ...expression.args].every((child) =>
        isConstructionFree(child, frame, environment),
      );
    default:
      return false;
  }
};

const isReadOnly = (expression: Expression): boolean => {
  switch (expression.kind) {
    case "Identifier":
    case "Number":
    case "String":
      return true;
    case "FieldAccess":
      return isReadOnly(expression.record);
    case "FunctionApplication":
      return [expression.function, ...expression.args].every(isReadOnly);
    default:
      return false;
  }
};

const generateKeptLazy = (generator: Generator, expression: Expression, frame: Frame) => {
  const keepLazyFrame = { ...frame, context: `keepLazyContext(${frame.context})` };
  return isConstructionFree(expression, frame, generator.environment)
    ? generateExpression(generator, expression, frame)
    : isReadOnly(expression)
      ? generateExpression(generator, expression, keepLazyFrame)
      : generateDelegate(generator, expression, keepLazyFrame);
};

const generateExpression = (generator: Generator, expression: Expression, frame: Frame): string => {
  const generate = (node: Expression, nodeFrame = frame) =>
    generateExpression(generator, node, nodeFrame);
  switch (expression.kind) {
    case "Number":
      if (isTlcInteger(expression.value)) return String(expression.value);
      return generateDelegate(generator, expression, frame);
    case "String":
      return JSON.stringify(expression.value);
    case "Identifier": {
      const substitution = frame.substitutions.get(expression.name);
      if (substitution !== undefined && isLocallyResolved(expression)) {
        return generateExpression(generator, substitution.argument, substitution.frame);
      }
      const local = frame.locals.get(expression.name);
      if (local) return local;
      const binding = frame.bindings.get(expression.name);
      if (binding !== undefined && isLocallyResolved(expression)) {
        return `read(${binding}, ${frame.context})`;
      }
      if (isLocallyResolved(expression)) {
        generator.isUnsupported ||= frame.isDetached;
        return generateDelegate(generator, expression, frame);
      }
      const global = findGlobalName(expression.name, generator.environment);
      if (global?.kind === "Variable") {
        const name = JSON.stringify(expression.name);
        const node = addReference(generator, expression);
        return `(${frame.state}?.[${global.index}] ?? unassigned(${name}, ${node}))`;
      }
      if (global?.kind === "Value") return addReference(generator, global.value);
      if (
        frame.isDetached &&
        global?.kind === "Definition" &&
        getCalledBody(expression, global.definition.body, generator.environment) === undefined &&
        !isTlcEvalReached(expression, generator.environment)
      ) {
        return `${addReference(generator, getEvaluator(expression, generator.environment))}(${frame.context})`;
      }
      return generateDelegate(generator, expression, frame);
    }
    case "Apply":
      return generateApply(generator, expression, frame);
    case "And":
    case "Or": {
      if (expression.operands.length === 0) return String(expression.kind === "And");
      const node = addReference(generator, expression);
      const operator = expression.kind === "And" ? " && " : " || ";
      return `(${expression.operands.map((operand, index) => `junct(${generate(operand)}, ${node}, ${index})`).join(operator)})`;
    }
    case "If":
      return `(condition(${generate(expression.condition)}, ${addReference(generator, expression)}) ? ${generate(expression.consequent)} : ${generate(expression.alternative)})`;
    case "Case": {
      if (!frame.isDetached) return generateDelegate(generator, expression, frame);
      const other = expression.other
        ? generate(expression.other)
        : `caseExhausted(${addReference(generator, expression)})`;
      return expression.arms.reduceRight(
        (rest, arm) =>
          `(caseCondition(${generate(arm.condition)}, ${addReference(generator, arm.condition)}) ? ${generate(arm.body)} : ${rest})`,
        other,
      );
    }
    case "Let":
      if (!frame.isDetached || !isSupportedLet(expression, generator.environment)) {
        return generateDelegate(generator, expression, frame);
      }
      return generateHelper(
        generator,
        frame,
        (bodyFrame) =>
          `${generateLetDeclarations(generator, expression, bodyFrame)} return ${generateExpression(generator, expression.body, bodyFrame)};`,
      );
    case "Except":
      if (!frame.isDetached) return generateDelegate(generator, expression, frame);
      if (isKeptLazy(expression)) keepLazy(expression.function);
      return generateHelper(generator, frame, (bodyFrame) => {
        const current = createLocal(generator);
        const node = addReference(generator, expression);
        const evaluatedFunction = generate(expression.function, bodyFrame);
        const updates = expression.updates.map((update) => {
          const keys = update.path.map((step) =>
            step.kind === "Field"
              ? JSON.stringify(step.name)
              : step.args.length === 1
                ? generate(step.args[0], bodyFrame)
                : `tuple([${step.args.map((arg) => generate(arg, bodyFrame)).join(", ")}])`,
          );
          const previous = createLocal(generator);
          const isFound = createLocal(generator);
          const value = generate(update.value, {
            ...bodyFrame,
            locals: new Map(bodyFrame.locals).set("@", previous),
          });
          return `let ${isFound} = false; ${current} = update(${current}, [${keys.join(", ")}], 0, (${previous}) => { ${isFound} = true; return ${value}; }); if (!${isFound}) exceptMissed(${node}, ${bodyFrame.context});`;
        });
        return `let ${current} = ${evaluatedFunction}; ${updates.join(" ")} return ${current};`;
      });
    case "ExceptAt":
      return frame.locals.get("@") ?? generateDelegate(generator, expression, frame);
    case "FunctionApplication": {
      keepLazy(expression.function);
      const evaluatedFunction = generateKeptLazy(generator, expression.function, frame);
      const functionCode = `(applied = ${evaluatedFunction}, typeof applied === "object" && (applied.kind === "Function" || applied.kind === "LazyFunction") ? applied : expectFunction(applied, ${addReference(generator, expression)}))`;
      const describeMissing = getMissingArgumentDescriber(generator.environment.runtime.version);
      const error = describeMissing ? `, ${addReference(generator, describeMissing)}` : "";
      if (expression.args.length === 1)
        return `apply(${functionCode}, ${generate(expression.args[0])}${error})`;
      return `apply(${functionCode}, tuple([${expression.args.map((arg) => generate(arg)).join(", ")}])${error})`;
    }
    case "FieldAccess":
      return `${addReference(generator, getFieldSelector(expression))}(${generate(expression.record)})`;
    case "Record": {
      const fields = getSortedFields(expression.fields);
      if (hasDuplicateFields(fields)) return generateDelegate(generator, expression, frame);
      const names = addReference(
        generator,
        fields.map((field) => field.name),
      );
      const values = `[${expression.fields.map((field) => generate(field.value)).join(", ")}]`;
      const writtenNames = expression.fields.map((field) => field.name);
      if (writtenNames.every((name, index) => name === fields[index].name)) {
        return `record(${names}, ${values})`;
      }
      const writtenIndexes = addReference(
        generator,
        fields.map((field) => expression.fields.indexOf(field)),
      );
      return `writtenRecord(${names}, ${writtenIndexes}, ${values}, ${addReference(generator, writtenNames)})`;
    }
    case "Tuple":
      return `tuple([${expression.elements.map((element) => generate(element)).join(", ")}])`;
    case "SetEnumeration":
      return `set([${expression.elements.map((element) => generate(element)).join(", ")}])`;
    case "Prime":
      if (frame.isPrimed) return generateDelegate(generator, expression, frame);
      return generate(expression.expression, {
        context: `(primed ??= prime(${frame.context}))`,
        state: frame.next,
        next: "undefined",
        isPrimed: true,
        locals: frame.locals,
        bindings: frame.bindings,
        substitutions: frame.substitutions,
        isDetached: frame.isDetached,
      });
    case "Unchanged": {
      const primed = generate({
        kind: "Prime",
        expression: expression.expression,
        location: expression.location,
      });
      generator.hasEmptied = true;
      const empty = generate(expression.expression, {
        context: `(emptied ??= ${addReference(generator, toEmptyContext)}(${frame.context}))`,
        state: frame.state,
        next: "undefined",
        isPrimed: false,
        locals: frame.locals,
        bindings: frame.bindings,
        substitutions: frame.substitutions,
        isDetached: frame.isDetached,
      });
      const evaluated = `equal(${empty}, ${primed})`;
      const subscript = expression.expression;
      const variables = getUnchangedVariables(subscript, generator.environment);
      if (
        !variables ||
        variables.length === 0 ||
        (subscript.kind === "Identifier" && generator.environment.variableIndex.has(subscript.name))
      ) {
        return evaluated;
      }
      const isAssigned = variables
        .map(
          (variable) =>
            `${frame.state}?.[${variable.index}] !== undefined && ${frame.next}?.[${variable.index}] !== undefined`,
        )
        .join(" && ");
      const isUnchanged = variables
        .map(
          (variable) =>
            `equal(${frame.state}[${variable.index}], ${frame.next}[${variable.index}])`,
        )
        .join(" && ");
      return `(${isAssigned} ? ${isUnchanged} : ${evaluated})`;
    }
    case "Forall":
    case "Exists":
      if (expression.bounds.every((bound) => bound.pattern.kind === "Name")) {
        return generateQuantifier(generator, expression, frame);
      }
      return generateDelegate(generator, expression, frame);
    case "Choose":
      if (expression.set && expression.pattern.kind === "Name") {
        return generateChoose(
          generator,
          expression,
          expression.set,
          expression.pattern.name,
          frame,
        );
      }
      return generateDelegate(generator, expression, frame);
    case "FunctionConstruction": {
      const bound = expression.bounds[0];
      if (
        expression.bounds.length === 1 &&
        bound.pattern.kind === "Name" &&
        !isRecursiveConstruction(expression) &&
        !isKeptLazy(expression)
      ) {
        return generateFunctionConstruction(generator, expression, bound.pattern.name, frame);
      }
      return generateDelegate(generator, expression, frame);
    }
    case "SetFilter":
      if (expression.bound.pattern.kind === "Name") {
        return generateSetFilter(generator, expression, expression.bound.pattern.name, frame);
      }
      return generateDelegate(generator, expression, frame);
    default:
      return generateDelegate(generator, expression, frame);
  }
};

export const generateEvaluator = (
  expression: Expression,
  environment: Environment,
): Evaluator | undefined => {
  if (!GENERATED_KINDS.has(expression.kind) || environment.bodyValues.has(expression)) {
    return undefined;
  }
  isCodeGenerationAllowed ??= getIsCodeGenerationAllowed();
  if (!isCodeGenerationAllowed) return undefined;
  const generator: Generator = {
    environment,
    references: [],
    helpers: [],
    counter: 0,
    hasEmptied: false,
    isUnsupported: false,
    inlined: [],
  };
  const frame: Frame = {
    context: "context",
    state: "state",
    next: "next",
    isPrimed: false,
    locals: new Map(),
    bindings: new Map(),
    substitutions: new Map(),
    isDetached: false,
  };
  const body = generateExpression(generator, expression, frame);
  if (body === "reference0(context)") return getEvaluator(expression, environment);
  generatedHelpers ??= createGeneratedHelpers();
  // An expression that reads more values than that, such as a tuple of a long string's code
  // units, the interpreter evaluates.
  if (Object.keys(generatedHelpers).length + generator.references.length > MAX_PARAMETERS) {
    return undefined;
  }
  const referenceNames = generator.references.map((_reference, index) => `reference${index}`);
  const source = `${generator.helpers.join("\n")}\nreturn (context) => { const state = context.state; const next = context.next; let primed;${generator.hasEmptied ? " let emptied;" : ""} let applied; return ${body}; };`;
  const factory = new Function(...Object.keys(generatedHelpers), ...referenceNames, source);
  return factory(...Object.values(generatedHelpers), ...generator.references);
};

const OPERATOR_KINDS = new Set([...GENERATED_KINDS, "Case", "Let", "Except"]);

interface TailLoop {
  closure: Closure;
  isRuntime: boolean;
  parameters: string[];
}

const isSupportedLet = (expression: Expression & { kind: "Let" }, environment: Environment) =>
  !environment.boundSubstitutions.lets.has(expression) &&
  expression.definitions.every(
    (definition) =>
      definition.kind === "Operator" && definition.params.length === 0 && !definition.isRecursive,
  );

// The definitions of a LET that its body reads first, in the order it reads them, each before the
// body reads any other name that it hasn't read or does anything else that can fail, whose values
// the LET can evaluate in their thunks' place, as the body would evaluate them then.
const getFirstDefinitions = (
  generator: Generator,
  expression: Expression & { kind: "Let" },
  frame: Frame,
) => {
  const environment = generator.environment;
  if (!isStrictEnvironment(environment) || expression.instances?.length) return [];
  const names = new Map<string, HeadName>();
  frame.bindings.forEach((_binding, name) =>
    names.set(name, { index: undefined, definition: undefined, isRead: false }),
  );
  frame.locals.forEach((_local, name) =>
    names.set(name, { index: undefined, definition: undefined, isRead: true }),
  );
  frame.substitutions.forEach((_substitution, name) => names.delete(name));
  const definitions = new Map<HeadName, Definition>();
  expression.definitions.forEach((definition) => {
    const name = {
      index: undefined,
      definition: { body: definition.body, names: new Map(names) },
      isRead: false,
    };
    names.set(definition.name, name);
    definitions.set(name, definition);
  });
  const walk: HeadWalk = { environment, reads: [], depth: 0 };
  walkHead(expression.body, names, walk, false);
  const reads = walk.reads.filter((read) => read.depth === 0);
  const firstOther = reads.findIndex((read) => {
    const definition = definitions.get(read.name);
    return (
      definition === undefined ||
      (read.isKeptLazy && !isConstructionFree(definition.body, frame, environment))
    );
  });
  return reads
    .slice(0, firstOther === -1 ? reads.length : firstOther)
    .flatMap((read) => definitions.get(read.name) ?? []);
};

const generateLetDeclarations = (
  generator: Generator,
  expression: Expression & { kind: "Let" },
  bodyFrame: Frame,
) => {
  const first = getFirstDefinitions(generator, expression, bodyFrame);
  const locals = new Map(first.map((definition) => [definition, createLocal(generator)]));
  // The thunks come first, as making one evaluates nothing, then the values in the order the body
  // reads them, none of which reads one after it. Each value is declared before any of them, as a
  // helper that the code of a thunk or of a value calls takes every local, read or not.
  const declarations = first.map((definition) => `let ${locals.get(definition)};`);
  const thunks = expression.definitions.map((definition) => {
    const local = locals.get(definition);
    if (local !== undefined) {
      bodyFrame.locals.set(definition.name, local);
      return "";
    }
    const binding = createLocal(generator);
    const thunk = generateCompiledThunk(generator, definition.body, bodyFrame);
    bodyFrame.bindings.set(definition.name, binding);
    return `const ${binding} = ${thunk};`;
  });
  const values = first.map(
    (definition) =>
      `${locals.get(definition)} = ${generateExpression(generator, definition.body, bodyFrame)};`,
  );
  return [...declarations, ...thunks, ...values].join(" ");
};

const isSelfCall = (expression: Expression, loop: TailLoop, environment: Environment) => {
  if (
    expression.kind !== "Apply" ||
    getKeyName(expression.operator) !== loop.closure.name ||
    isLocallyResolved(expression) ||
    expression.args.length !== loop.parameters.length
  ) {
    return false;
  }
  const callee = resolveGlobalOperator(expression.operator, environment);
  return callee?.kind === "Closure" && callee.body === loop.closure.body;
};

const hasTailCall = (expression: Expression, loop: TailLoop, environment: Environment): boolean => {
  if (expression.kind === "If") {
    return (
      hasTailCall(expression.consequent, loop, environment) ||
      hasTailCall(expression.alternative, loop, environment)
    );
  }
  if (expression.kind === "Case" && loop.isRuntime) {
    return (
      expression.arms.some((arm) => hasTailCall(arm.body, loop, environment)) ||
      (expression.other !== undefined && hasTailCall(expression.other, loop, environment))
    );
  }
  if (expression.kind === "Let") {
    return (
      !expression.definitions.some((definition) => definition.name === loop.closure.name) &&
      hasTailCall(expression.body, loop, environment)
    );
  }
  return isSelfCall(expression, loop, environment);
};

const generateTailStatement = (
  generator: Generator,
  expression: Expression,
  frame: Frame,
  loop: TailLoop,
): string => {
  if (!hasTailCall(expression, loop, generator.environment)) {
    return `return ${generateExpression(generator, expression, frame)};`;
  }
  if (expression.kind === "If") {
    return `if (condition(${generateExpression(generator, expression.condition, frame)}, ${addReference(generator, expression)})) { ${generateTailStatement(generator, expression.consequent, frame, loop)} } else { ${generateTailStatement(generator, expression.alternative, frame, loop)} }`;
  }
  if (expression.kind === "Case" && loop.isRuntime) {
    const other = expression.other
      ? generateTailStatement(generator, expression.other, frame, loop)
      : `caseExhausted(${addReference(generator, expression)});`;
    return expression.arms.reduceRight(
      (rest, arm) =>
        `if (caseCondition(${generateExpression(generator, arm.condition, frame)}, ${addReference(generator, arm.condition)})) { ${generateTailStatement(generator, arm.body, frame, loop)} } else { ${rest} }`,
      other,
    );
  }
  if (expression.kind === "Let") {
    generator.isUnsupported ||= !isSupportedLet(expression, generator.environment);
    const bodyFrame = {
      ...frame,
      locals: new Map(frame.locals),
      bindings: new Map(frame.bindings),
    };
    const declarations = generateLetDeclarations(generator, expression, bodyFrame);
    return `{ ${declarations} ${generateTailStatement(generator, expression.body, bodyFrame, loop)} }`;
  }
  if (expression.kind !== "Apply") return "";
  const bindings = expression.args.map((arg) =>
    loop.isRuntime && arg.kind !== "Identifier" && arg.kind !== "String" && arg.kind !== "Number"
      ? `valueBinding(${generateExpression(generator, arg, frame)})`
      : generateArgumentBinding(generator, arg, frame),
  );
  const assignments = bindings.map((binding, index) => `${loop.parameters[index]} = ${binding};`);
  const turn = loop.isRuntime ? "" : ` if (++turn === ${TAIL_CALL_LIMIT}) overflow();`;
  return `${assignments.join(" ")}${turn} continue;`;
};

export const generateOperator = (
  closure: Closure,
  environment: Environment,
): ((context: Context, ...args: (Value | ArgumentBinding)[]) => Value) | undefined => {
  if (!OPERATOR_KINDS.has(closure.body.kind)) return undefined;
  isCodeGenerationAllowed ??= getIsCodeGenerationAllowed();
  if (!isCodeGenerationAllowed) return undefined;
  const generator: Generator = {
    environment,
    references: [],
    helpers: [],
    counter: 0,
    hasEmptied: false,
    isUnsupported: false,
    inlined: [],
  };
  const parameters = closure.params.map((_param, index) => `binding${index}`);
  // The code takes the values of the arguments that its head reads, as calls pass them, in the
  // head's order, then the bindings of the others.
  const reads = getOperatorHead(closure, environment).reads;
  const values = reads.map((read) => `value${read.index}`);
  const lazyIndexes = closure.params.flatMap((_param, index) =>
    reads.some((read) => read.index === index) ? [] : [index],
  );
  const loop = {
    closure,
    isRuntime: isRuntimeBody(closure.body, environment),
    parameters: closure.params.map((_param, index) => `tail${index}`),
  };
  const isLooped = hasTailCall(closure.body, loop, environment);
  const frame: Frame = {
    context: "context",
    state: "state",
    next: "next",
    isPrimed: false,
    locals: new Map(
      isLooped
        ? []
        : reads.map((read, position) => [closure.params[read.index].name, values[position]]),
    ),
    bindings: new Map(
      (isLooped ? closure.params.map((_param, index) => index) : lazyIndexes).map((index) => [
        closure.params[index].name,
        parameters[index],
      ]),
    ),
    substitutions: new Map(),
    isDetached: true,
  };
  // A loop rebinds each argument at each turn, so it reads the values it was passed as bindings.
  const loopStart = reads
    .map(
      (read, position) => `let ${loop.parameters[read.index]} = valueBinding(${values[position]});`,
    )
    .join(" ");
  const body = isLooped
    ? `${loopStart} for (let turn = 0; ; ) { ${parameters.map((parameter, index) => `const ${parameter} = ${loop.parameters[index]};`).join(" ")} ${generateTailStatement(generator, closure.body, frame, loop)} }`
    : `return ${generateExpression(generator, closure.body, frame)};`;
  const signature = [
    ...values,
    ...lazyIndexes.map((index) => (isLooped ? loop.parameters : parameters)[index]),
  ];
  generatedHelpers ??= createGeneratedHelpers();
  if (
    generator.isUnsupported ||
    Object.keys(generatedHelpers).length + generator.references.length > MAX_PARAMETERS
  ) {
    return undefined;
  }
  const referenceNames = generator.references.map((_reference, index) => `reference${index}`);
  const source = `${generator.helpers.join("\n")}\nreturn (context${signature.map((parameter) => `, ${parameter}`).join("")}) => { const state = context.state; const next = context.next; let primed;${generator.hasEmptied ? " let emptied;" : ""} let applied; ${body} };`;
  const factory = new Function(...Object.keys(generatedHelpers), ...referenceNames, source);
  return factory(...Object.values(generatedHelpers), ...generator.references);
};
