import {
  getChildren,
  getFunctionConstruction,
  getOpDefBody,
  isLocallyResolved,
  type Definition,
  type Expression,
  type SourceRange,
} from "./ast";
import { formatRange, TlaSetBoundError } from "./errors";
import {
  copySubstitute,
  frameSubstitutions,
  getActionPredicate,
  getInstanceFrame,
  isCalledCopy,
  isSubstitutedOccurrence,
  isSubstitutionDefinition,
  substitutedExpressions,
  substitutionFrames,
  syntheticIdentifiers,
  type Substitution,
} from "./instances";
import { getHashMapBucket, getHashMapCapacity, getLongHash } from "./java-hash";
import {
  getBoundNames,
  getBoundSets,
  getPatternNames,
  isInstantiated,
  isSameRange,
  SELECTION_NAME,
  untracedExpressions,
} from "./resolve";
import type { Environment, Scope } from "./evaluate";
import type { TlcVersion } from "./tlc/version";
import { getRootKey } from "./root-key";
import { describeNode } from "./describe-expression";
import { getTlcFingerprint } from "./tlc/fingerprint";
import { resolveSynonym } from "./tlc/jar-data";
import {
  addCost,
  compareValues,
  computeOnFailure,
  createSetOperation,
  drainChargedSet,
  getCardinality,
  getChargedSet,
  getEnumeratedDomainSize,
  getDrawnSet,
  getFilterInput,
  getLazySubsetAt,
  getLazySubsetCount,
  getLazySubsets,
  getMaximumSetSize,
  getProductComponent,
  getStreamedElements,
  getStreamedSize,
  getValueNode,
  hasSetCost,
  isChargedMember,
  isElementOf,
  isElementOfWith,
  getSubsetBaseSize,
  isCartesianProduct,
  isChargedEmpty,
  convertArgumentSet,
  convertSubsetBase,
  shareOrderedSubsetBase,
  shareSubsetBase,
  MAXIMUM_ENUMERATED_SUBSET_BASE,
  isEmptySet,
  isPowerSet,
  createInfiniteCheckError,
  createInfiniteFilterError,
  everyChargedElement,
  isFiniteSet,
  hasLazyPart,
  isCostedSet,
  isElementOfSetLikeTlc,
  isReducibleSet,
  isStreamedSubset,
  isTlcEnumerable,
  markStreamedSet,
  setTrace,
  shouldCheckProductEmptiness,
  someStreamedElement,
  stopFirstAttempt,
  toFiniteSet,
  type CartesianProduct,
  type ChargeTable,
  type CostedSetValue,
  type IntervalValue,
  type LazySubsets,
  type ObjectValue,
  type SetOperationValue,
  type SetValue,
  type UnionValue,
  type Value,
} from "./values";
import { withRangeEnd } from "./source-location";

export type CoverageKind = "init" | "next" | "invariant" | "constraint" | "implied";

interface CoverageRelation {
  kind: CoverageKind;
  label: string;
  expression: Expression;
  scope: Scope | undefined;
  node: number;
}

export interface Coverage extends ChargeTable {
  current: number;
  expressions: (Expression | undefined)[];
  ranges: (SourceRange | undefined)[];
  firstChild: number[];
  lastChild: number[];
  nextSibling: number[];
  prefixes: number[];
  isPart: boolean[];
  isPrimed: boolean[];
  isUnchanged: boolean[];
  twins: number[];
  appliedBodies: (AppliedBody[] | undefined)[];
  children: ChildTable;
  roots: number[];
  primary: number[];
  sites: WeakMap<Expression, CoverageSite>;
  siteCount: number;
  registers: Uint8Array;
  relations: CoverageRelation[];
  substitutionNodes: Map<number, Map<Substitution, number>>;
  frames: CoverageFrame[];
  hiddenFrames: CoverageFrame[];
  nextState: NextStateMode;
}

interface CoverageSite {
  id: number;
  isCovered: boolean;
  outer: number;
  node: number;
}

interface ChildTable {
  count: number;
  slots: Int32Array;
}

interface AppliedBody {
  after: number;
  node: number;
}

interface CoverageFrame {
  frame: Expression;
  opened: Expression[];
  root: number;
  isCached: boolean;
  counted: Substitution[];
  countedWithoutNext: Substitution[];
  values: Map<Substitution, Value> | undefined;
}

export interface CoverageOrigin {
  kind: "Coverage";
  node: number;
  frames: CoverageFrame[];
}

export type NextStateMode = "given" | "empty";

export interface CoverageReport {
  variables: CoverageVariable[];
  relations: CoverageRelationReport[];
}

export interface CoverageOutput {
  kind: "coverage";
  coverage: CoverageReport;
}

interface CoverageVariable {
  label: string;
  distinct: number;
}

interface CoverageRelationReport {
  kind: CoverageKind;
  label: string;
  distinct: number;
  generated: number;
  expressions: CoverageExpression[];
}

interface CoverageExpression {
  location: string;
  depth: number;
  count: number;
  cost: number;
}

interface Local {
  name: string;
  definition: Definition | undefined;
  scope: Local | undefined;
  operatorBody: Expression | undefined;
  parent: Local | undefined;
}

interface Resolved {
  definition: Definition;
  scope: Local | undefined;
}

export const letDefinitions = new WeakMap<Scope, Definition>();

export const getLetDefinition = (name: string | undefined, scope: Scope | undefined) => {
  for (let node = scope; node; node = node.parent) {
    if (node.name === name) return letDefinitions.get(node);
  }
  return undefined;
};

const STANDARD_MODULES = new Set([
  "FiniteSets",
  "Sequences",
  "Bags",
  "Naturals",
  "Integers",
  "Reals",
  "RealTime",
  "Randomization",
  "TLC",
]);

const REGISTER_BITS = 10;
const REGISTERS = 1 << REGISTER_BITS;

export const getCoverageEnvironment = (
  environment: Environment,
  interval: number | undefined,
): Environment => {
  if (interval === undefined) return environment;
  // TLC enumerates until it decides membership, then once more to find the end.
  const isMember = (element: Value, set: Value): boolean => {
    if (typeof set !== "object") return isElementOf(element, set);
    if (
      set.kind === "Set" &&
      (isCostedSet(coverage, element) || (coverage.hasHashedSet && hasLazyPart(element)))
    ) {
      return isElementOfSetLikeTlc(element, set);
    }
    if (set.kind === "KSubset") {
      if (isChargedEmpty(coverage, set) || chargeSize(coverage, element) !== set.size) return false;
      return isTlcEnumerable(element)
        ? isMember(element, { kind: "Subset", base: set.base, cost: set.cost })
        : isElementOf(element, set);
    }
    if (set.kind !== "Subset" && set.kind !== "Union")
      return isElementOfWith(element, set, isMember);
    const isDrawnMember = isChargedMember(coverage, element, set);
    if (isDrawnMember !== undefined) return isDrawnMember;
    const isSubset = set.kind === "Subset";
    const sets = setTrace.sets;
    sets?.push(set);
    const drawn = shareSubsetBase(isSubset ? element : set.base, coverage);
    const visit = (item: Value, inner: Value) => {
      count++;
      return isMember(item, inner);
    };
    let count = 0;
    let isElement: boolean | undefined;
    try {
      isElement = isSubset
        ? isElementOfWith(drawn, set, visit)
        : isElementOfWith(element, drawn === set.base ? set : { ...set, base: drawn }, visit);
      sets?.pop();
      return isElement;
    } finally {
      const depth = setTrace.sets?.length ?? 0;
      try {
        const enumerator = createEnumerator(coverage, drawn, count, false);
        for (let index = 0; index < count; index++) enumerator.next();
        if (isElement === isSubset) enumerator.next();
      } finally {
        if (setTrace.sets) setTrace.sets.length = depth;
      }
    }
  };
  const coverage: Coverage = {
    current: -1,
    hasHashedSet: false,
    expressions: [],
    ranges: [],
    firstChild: [],
    lastChild: [],
    nextSibling: [],
    prefixes: [],
    isPart: [],
    isPrimed: [],
    isUnchanged: [],
    twins: [],
    appliedBodies: [],
    children: { count: 0, slots: new Int32Array(INITIAL_CHILD_SLOTS) },
    roots: [],
    primary: [],
    costs: { secondary: [], counted: 0 },
    costModels: [],
    sites: new WeakMap(),
    siteCount: 0,
    values: new WeakMap(),
    registers: new Uint8Array(environment.variables.length * REGISTERS),
    relations: [],
    substitutionNodes: new Map(),
    frames: [],
    hiddenFrames: [],
    nextState: "given",
    isMember,
    convertCharged: (set, convert, isSortedRead, isCached) =>
      convertCharged(coverage, set, convert, isSortedRead, isCached),
    chargeIsEmpty: (set) => chargeIsEmpty(coverage, set),
    isFinite: (set) => chargeIsFinite(coverage, set),
  };
  return {
    ...environment,
    evaluators: new WeakMap(),
    entryEvaluators: new WeakMap(),
    definitionEvaluators: new WeakMap(),
    coverage,
  };
};

interface CoverageCounts {
  primary: number[];
  secondary: number[];
}

export const getCounts = (coverage: Coverage): CoverageCounts => ({
  primary: coverage.primary.slice(),
  secondary: coverage.costs.secondary.slice(),
});

export const setCounts = (coverage: Coverage, counts: CoverageCounts) => {
  Object.assign(coverage.primary, counts.primary);
  Object.assign(coverage.costs.secondary, counts.secondary);
};

export const runUncounted = <Result>(coverage: Coverage | undefined, run: () => Result): Result => {
  if (!coverage) return run();
  const counts = getCounts(coverage);
  try {
    return run();
  } finally {
    setCounts(coverage, counts);
  }
};

const CHILD_SLOT_SHIFT = 2;
const CHILD_SLOT_WIDTH = 1 << CHILD_SLOT_SHIFT;
const INITIAL_CHILD_SLOTS = 256 * CHILD_SLOT_WIDTH;

export const getCoverageSite = (coverage: Coverage, expression: Expression) => {
  const known = coverage.sites.get(expression);
  if (known !== undefined) return known;
  const site: CoverageSite = { id: coverage.siteCount++, isCovered: false, outer: -1, node: -1 };
  coverage.sites.set(expression, site);
  return site;
};

const findChildSlot = (slots: Int32Array, node: number, siteId: number) => {
  const mask = slots.length - 1;
  const mixed = Math.imul(node, 0x9e3779b1) ^ Math.imul(siteId, 0x85ebca6b);
  let slot = ((mixed ^ (mixed >>> 15)) << CHILD_SLOT_SHIFT) & mask;
  while (slots[slot] !== 0 && (slots[slot + 1] !== node || slots[slot + 2] !== siteId)) {
    slot = (slot + CHILD_SLOT_WIDTH) & mask;
  }
  return slot;
};

const addChild = (coverage: Coverage, node: number, expression: Expression, child: number) => {
  const children = coverage.children;
  const site = getCoverageSite(coverage, expression);
  const slot = findChildSlot(children.slots, node, site.id);
  if (children.slots[slot] !== 0) return;
  if (site.outer === -1 && coverage.expressions[node] !== expression) {
    site.outer = node;
    site.node = child;
  }
  children.slots[slot] = child + 1;
  children.slots[slot + 1] = node;
  children.slots[slot + 2] = site.id;
  children.count++;
  if (children.count * 2 * CHILD_SLOT_WIDTH <= children.slots.length) return;
  const grown = new Int32Array(children.slots.length * 2);
  for (let slotStart = 0; slotStart < children.slots.length; slotStart += CHILD_SLOT_WIDTH) {
    if (children.slots[slotStart] === 0) continue;
    const entry = children.slots.subarray(slotStart, slotStart + CHILD_SLOT_WIDTH);
    grown.set(entry, findChildSlot(grown, entry[1], entry[2]));
  }
  children.slots = grown;
};

const addNode = (
  coverage: Coverage,
  expression: Expression | undefined,
  range: SourceRange | undefined,
  parent: number,
  isPart: boolean,
) => {
  const node = coverage.expressions.length;
  coverage.expressions.push(expression);
  coverage.ranges.push(range);
  coverage.firstChild.push(-1);
  coverage.lastChild.push(-1);
  coverage.nextSibling.push(-1);
  coverage.prefixes.push(-1);
  coverage.isPart.push(isPart);
  coverage.isPrimed.push(false);
  coverage.isUnchanged.push(expression?.kind === "Unchanged");
  coverage.twins.push(-1);
  coverage.appliedBodies.push(undefined);
  coverage.roots.push(parent === -1 ? node : coverage.roots[parent]);
  coverage.primary.push(0);
  coverage.costs.secondary.push(0);
  coverage.costModels.push({ costs: coverage.costs, node });
  if (expression) getCoverageSite(coverage, expression).isCovered = true;
  if (parent === -1) return node;
  const last = coverage.lastChild[parent];
  if (last === -1) coverage.firstChild[parent] = node;
  if (last !== -1) coverage.nextSibling[last] = node;
  coverage.lastChild[parent] = node;
  return node;
};

const findCoverageRelation = (coverage: Coverage, kind: CoverageKind, expression: Expression) =>
  coverage.relations.find(
    (relation) => relation.kind === kind && relation.expression === expression,
  )?.node;

const getRelationRange = (expression: Expression) =>
  expression.location.range ??
  (expression.kind === "Let" ? expression.body.location.range : undefined);

export const addCoverageRelation = (
  coverage: Coverage,
  kind: CoverageKind,
  label: string,
  expression: Expression,
  scope?: Scope,
) => {
  const shared = kind === "next" ? findCoverageRelation(coverage, kind, expression) : undefined;
  if (shared !== undefined) return shared;
  const node = addNode(coverage, undefined, getRelationRange(expression), -1, false);
  coverage.relations.push({ kind, label, expression, scope, node });
  return node;
};

const getPredicateRange = (expression: Expression) =>
  getActionPredicate(expression).location.range ?? expression.location.range;

export const getCoverageLabel = (
  name: string | undefined,
  expression: Expression,
  environment: Environment,
  actionHead?: SourceRange,
  actionBody?: SourceRange,
) => {
  const rootKey = name === undefined || actionHead ? undefined : getRootKey(name, environment);
  const key =
    rootKey === undefined ? undefined : (environment.substitutions.get(rootKey) ?? rootKey);
  const definition = key === undefined ? undefined : environment.definitions.get(key);
  const head = actionHead ?? (definition?.kind === "Operator" ? definition.head : undefined);
  const range = getRelationRange(expression);
  const actual = getPredicateRange(expression) ?? range;
  const label = actionHead
    ? name
    : key === undefined
      ? undefined
      : (environment.instanceNames.get(key) ?? definition?.name);
  if (label === undefined || !head) {
    const predicate = getActionPredicate(expression);
    if (predicate.kind === "Number") return `Action ${describeNode(predicate)}`;
    return `Action ${actual ? formatRange(actual) : "Unknown location"}`;
  }
  const isBody = actionHead
    ? isSameRange(actionBody, getPredicateRange(expression))
    : definition && isSameRange(getRelationRange(definition.body), range);
  if (isBody || !actual) return `${label} ${formatRange(head)}`;
  return `${label} ${formatRange(head)} (${actual.start.line} ${actual.start.column} ${actual.end.line} ${actual.end.column})`;
};

const getRangeKey = (range: SourceRange) =>
  `${range.module}:${range.start.line}:${range.start.column}:${range.end.line}:${range.end.column}`;

const bindNames = (
  names: string[],
  locals: Local | undefined,
  operatorBodies?: (Expression | undefined)[],
) =>
  names.reduce<Local | undefined>(
    (parent, name, index) => ({
      name,
      definition: undefined,
      scope: undefined,
      operatorBody: operatorBodies?.[index],
      parent,
    }),
    locals,
  );

const findLocal = (locals: Local | undefined, name: string) => {
  for (let local = locals; local; local = local.parent) {
    if (local.name === name) return local;
  }
  return undefined;
};

const bindLocalDefinitions = (definitions: Definition[], locals: Local | undefined) => {
  const inner = definitions.reduce<Local | undefined>(
    (parent, definition) => ({
      name: definition.name,
      definition,
      scope: undefined,
      operatorBody: undefined,
      parent,
    }),
    locals,
  );
  for (let local = inner; local !== locals && local; local = local.parent) local.scope = inner;
  return inner;
};

const getSubstitutedRange = (expression: Expression) =>
  substitutionFrames.get(expression)?.find((frame) => !frameSubstitutions.has(frame))?.location
    .range;

const getChildNodes = (coverage: Coverage, node: number) => {
  const children: number[] = [];
  for (let child = coverage.firstChild[node]; child !== -1; child = coverage.nextSibling[child]) {
    children.push(child);
  }
  return children;
};

// CostModelNode#children is keyed by SemanticNode, and the instances of one module share SANY's instanced body, so TLC keeps one node for the copies of each expression in it.
const pairTwins = (coverage: Coverage, sources: number[], copies: number[]) => {
  const paired = new Set<number>();
  for (const copy of copies) {
    const range = coverage.ranges[copy];
    const source = sources.find(
      (candidate) =>
        !paired.has(candidate) &&
        (coverage.ranges[candidate] === range || isSameRange(coverage.ranges[candidate], range)),
    );
    if (source === undefined) continue;
    paired.add(source);
    coverage.twins[copy] = source;
    pairTwins(coverage, getChildNodes(coverage, source), getChildNodes(coverage, copy));
  }
};

export const getEnteredFrames = (expression: Expression, frames: Expression[]) =>
  (substitutionFrames.get(expression) ?? []).filter(
    (frame) => frameSubstitutions.has(frame) && !frames.includes(frame),
  );

const getUnboundBody = (expression: Expression, environment: Environment): Expression =>
  expression.kind === "Let" &&
  (expression.location.range === undefined || environment.boundSubstitutions.lets.has(expression))
    ? getUnboundBody(expression.body, environment)
    : expression;

const getReplaced = (substitution: Substitution) =>
  substitution.replacement.kind === "Lambda"
    ? substitution.replacement.body
    : substitution.replacement;

const shareSites = (
  coverage: Coverage,
  environment: Environment,
  original: Expression,
  copy: Expression,
) => {
  const source = getUnboundBody(original, environment);
  const body = getUnboundBody(copy, environment);
  if (body === source) return;
  coverage.sites.set(body, getCoverageSite(coverage, source));
  shareChildSites(coverage, environment, source, body);
};

const getWrittenChildren = (expression: Expression) =>
  getChildren(expression).filter((child) => !syntheticIdentifiers.has(child));

const shareChildSites = (
  coverage: Coverage,
  environment: Environment,
  original: Expression,
  copy: Expression,
) => {
  if (original.kind !== copy.kind) return;
  const children = getWrittenChildren(copy);
  const originals = getWrittenChildren(original);
  if (children.length !== originals.length) return;
  for (const [index, child] of originals.entries()) {
    shareSites(coverage, environment, child, children[index]);
  }
};

export const shareRewrittenSites = (
  coverage: Coverage,
  environment: Environment,
  expression: Expression,
) => {
  const source = environment.boundSubstitutions.sources.get(expression);
  if (source) shareSites(coverage, environment, source, expression);
  const lambda = environment.boundSubstitutions.lambdas.get(expression);
  if (lambda) shareSites(coverage, environment, getReplaced(lambda), expression);
  const substitution = substitutedExpressions.get(expression);
  if (!substitution) return;
  const original = substitution.replacement;
  if (isSubstitutedOccurrence(expression, substitution)) {
    shareChildSites(coverage, environment, original, getUnboundBody(expression, environment));
  } else shareSites(coverage, environment, original, expression);
};

export const buildCoverage = (
  coverage: Coverage,
  environment: Environment,
  primedRanges: SourceRange[],
) => {
  const primed = new Set(primedRanges.map(getRangeKey));
  const stack: number[] = [];
  const frames: Expression[] = [];
  const definitions: (Definition | undefined)[] = [];
  const walking: Definition[] = [];
  const letBodies = new Map<Expression, Expression>();
  const lets: { outer: number; node: number }[] = [];
  const recursions = new Map<number, number[]>();
  const applications = new Map<Expression, number[]>();
  const instancedTops = new Map<number, number[]>();
  let unadopted: Expression | undefined;
  let isInSubstitute = false;

  const getWalkedDefinition = (name: string): Resolved | undefined => {
    const definition =
      environment.definitions.get(name) ??
      environment.configuredDefinitions.get(name) ??
      environment.replacedDefinitions.get(name);
    const module = definition?.location.range?.module ?? definition?.body.location.range?.module;
    // Deviation from TLC: CostModelCreator expands every non-recursive operator per call path, which runs out of memory on JS.tla, so its operators stay unexpanded like a standard module's.
    return definition &&
      !STANDARD_MODULES.has(module ?? "") &&
      !environment.runtimeModules.has(module ?? "")
      ? { definition, scope: undefined }
      : undefined;
  };

  const resolve = (expression: Expression, name: string, locals: Local | undefined) => {
    if (isLocallyResolved(expression)) {
      const local = findLocal(locals, name);
      return local?.definition && { definition: local.definition, scope: local.scope };
    }
    const target = environment.substitutions.get(name) ?? name;
    return environment.variableIndex.has(target) ? undefined : getWalkedDefinition(target);
  };

  const enter = (
    expression: Expression | undefined,
    range: SourceRange | undefined,
    walkChildren: (node: number) => void,
    isPart = false,
    definition?: Definition,
  ) => {
    const node = addNode(coverage, expression, range, stack.at(-1) ?? -1, isPart);
    if (expression) {
      for (let index = stack.length - 1; index >= 0; index--) {
        addChild(coverage, stack[index], expression, node);
        if (!coverage.isPart[stack[index]]) break;
      }
    }
    coverage.isPrimed[node] =
      !isInSubstitute && range !== undefined && primed.has(getRangeKey(range));
    const applied =
      expression === unadopted ? undefined : expression && applications.get(expression);
    for (const application of applied ?? []) {
      const bodies = (coverage.appliedBodies[application] ??= []);
      const adopted = bodies.find((item) => coverage.expressions[item.node] === expression);
      if (adopted) adopted.node = node;
      else bodies.push({ after: coverage.lastChild[application], node });
    }
    const body = expression && letBodies.get(expression);
    if (body) {
      for (let index = 0; index < stack.length; index++) {
        const outer = stack[index];
        if (coverage.expressions[outer] === body) lets.push({ outer, node });
      }
    }
    if (definition?.kind === "Operator" && definition.isRecursive) {
      const outer = stack.findLast((item) => definitions[item] === definition);
      if (outer !== undefined) {
        const inner = recursions.get(outer);
        if (inner) inner.push(node);
        else recursions.set(outer, [node]);
      }
    }
    definitions[node] = definition;
    stack.push(node);
    walkChildren(node);
    stack.pop();
    return node;
  };

  // TLC's CoverageHashTable stops only at a RECURSIVE operator on the walk, and SANY points a function's self-reference at its bound identifier.
  const shouldStopAt = (definition: Definition) => {
    if (definition.kind === "Operator")
      return definition.isRecursive && walking.includes(definition);
    for (let index = walking.length - 1; index >= 0; index--) {
      const walked = walking[index];
      if (walked === definition) return true;
      if (walked.kind === "Operator" && walked.isRecursive) return false;
    }
    return false;
  };

  const walkDefinition = (resolved: Resolved, operatorBodies?: (Expression | undefined)[]) => {
    const definition = resolved.definition;
    if (shouldStopAt(definition)) return;
    walking.push(definition);
    const names =
      definition.kind === "Function"
        ? getBoundNames(definition.bounds)
        : definition.params.map((param) => param.name);
    if (definition.kind === "Function") {
      enter(getFunctionConstruction(definition), definition.location.range, () => {
        walk(definition.body, bindNames(names, resolved.scope));
        for (const set of getBoundSets(definition.bounds)) walk(set, resolved.scope);
      });
    } else {
      walk(definition.body, bindNames(names, resolved.scope, operatorBodies));
    }
    walking.pop();
  };

  const walkConfigSubstitute = (
    name: string,
    substitute: Resolved,
    operatorBodies?: (Expression | undefined)[],
  ) => {
    const isNested = isInSubstitute;
    isInSubstitute = true;
    // CostModelCreator adds a substitute's body only where SANY makes it an OpApplNode, so TLC's lookups in a LET or label body fall back to the application.
    const body = substitute.definition.body;
    const outer = body.kind === "Let" || body.kind === "Label" ? stack.splice(0) : [];
    walkDefinition(substitute);
    stack.push(...outer);
    isInSubstitute = isNested;
    const replaced = getWalkedDefinition(name);
    if (replaced) walkDefinition(replaced, operatorBodies);
  };

  const hasParams = (resolved: Resolved | undefined) =>
    resolved?.definition.kind === "Operator" && resolved.definition.params.length > 0;

  // SANY gives an instance's operator a SubstInNode body, which CostModelCreator connects to no application.
  const getConnectedBody = (definition: Definition | undefined) => {
    if (definition?.kind !== "Operator") return undefined;
    const body = getUnboundBody(definition.body, environment);
    for (let outer = definition.body; outer !== body && outer.kind === "Let"; outer = outer.body) {
      if (getInstanceFrame(outer)) return undefined;
    }
    return getInstanceFrame(body) ? undefined : body;
  };

  const getOperatorBody = (argument: Expression, locals: Local | undefined) => {
    // SANY's OpArgNode names the operator constant an instance substitutes, so CostModelCreator connects no body to it.
    if (substitutedExpressions.has(argument)) return undefined;
    if (argument.kind === "Lambda") {
      const body = argument.body;
      return body.kind === "Apply" && untracedExpressions.has(body)
        ? getConnectedBody(resolve(body, body.operator, locals)?.definition)
        : getUnboundBody(body, environment);
    }
    if (argument.kind !== "Identifier") return undefined;
    const definition = resolve(argument, argument.name, locals)?.definition;
    if (definition && "isLetSubstitute" in definition) return undefined;
    if (definition?.kind !== "Operator" || definition.params.length === 0) {
      return isLocallyResolved(argument)
        ? findLocal(locals, argument.name)?.operatorBody
        : undefined;
    }
    return getConnectedBody(definition);
  };

  const walkArgument = (
    argument: Expression,
    index: number,
    callee: Definition | undefined,
    locals: Local | undefined,
  ) => {
    if (argument.kind === "Lambda") {
      walk(argument.body, bindNames(argument.params, locals));
      return;
    }
    if (argument.kind === "Identifier") {
      const resolved = resolve(argument, argument.name, locals);
      const isOperator =
        (callee?.kind === "Operator" && (callee.params[index]?.arity ?? 0) > 0) ||
        hasParams(resolved);
      if (isOperator) {
        if (!resolved) return;
        const outer = unadopted;
        // SANY's OpArgNode holds the operator as declared, so CostModelCreator doesn't visit the definition the config substitutes for it.
        if (!isLocallyResolved(argument) && environment.substitutions.has(argument.name)) {
          unadopted = getUnboundBody(resolved.definition.body, environment);
        }
        walkDefinition(resolved);
        unadopted = outer;
        return;
      }
    }
    walk(argument, locals);
  };

  const walkJunction = (
    expression: Expression & { kind: "And" | "Or" },
    count: number,
    range: SourceRange | undefined,
    locals: Local | undefined,
  ): number =>
    enter(
      count === expression.operands.length ? expression : undefined,
      range,
      () => {
        const operands = expression.operands;
        if (count > 2 && !expression.isBulleted) {
          const end = expression.prefixEnds?.[count - 3];
          const prefix = walkJunction(
            expression,
            count - 1,
            range && end ? withRangeEnd(range, end) : range,
            locals,
          );
          coverage.prefixes[stack.at(-1) ?? -1] = prefix;
          walk(operands[count - 1], locals);
          return;
        }
        for (const operand of operands.slice(0, count)) walk(operand, locals);
      },
      count < expression.operands.length,
    );

  const getRewritten = (substitution: Substitution) => {
    const original = substitution.replacement;
    for (const frame of frames) {
      const rewritten = environment.boundSubstitutions.rewritten.get(frame)?.get(substitution);
      if (rewritten) {
        return isSubstitutedOccurrence(rewritten, substitution)
          ? copySubstitute(rewritten)
          : rewritten;
      }
      const name =
        original.kind === "Identifier"
          ? environment.boundSubstitutions.copies.get(frame)?.get(original.name)
          : undefined;
      if (name !== undefined) return { ...original, name };
    }
    return getReplaced(substitution);
  };

  const walkSubstitutions = (expression: Expression, locals: Local | undefined) => {
    const entered = getEnteredFrames(expression, frames);
    const parent = stack.at(-1) ?? -1;
    for (const frame of entered) {
      frames.push(frame);
      for (const substitution of frameSubstitutions.get(frame)?.() ?? []) {
        const original = substitution.replacement;
        const rewritten = getRewritten(substitution);
        shareSites(coverage, environment, getReplaced(substitution), rewritten);
        const inner = original.kind === "Lambda" ? bindNames(original.params, locals) : locals;
        const enteredFrames = walkSubstitutions(rewritten, inner);
        walkReplacement(rewritten, inner);
        frames.length -= enteredFrames;
        const node = parent === -1 ? -1 : coverage.lastChild[parent];
        const isReplacement =
          original.kind !== "Lambda" &&
          node !== -1 &&
          coverage.expressions[node] === getUnboundBody(rewritten, environment);
        if (!isReplacement) continue;
        const root = coverage.roots[node];
        const nodes = coverage.substitutionNodes.get(root) ?? new Map<Substitution, number>();
        coverage.substitutionNodes.set(root, nodes.set(substitution, node));
      }
    }
    return entered.length;
  };

  const walk = (expression: Expression, locals: Local | undefined): void => {
    shareRewrittenSites(coverage, environment, expression);
    const entered = walkSubstitutions(expression, locals);
    walkExpression(expression, locals);
    frames.length -= entered;
  };

  const walkExpression = (expression: Expression, locals: Local | undefined): void => {
    const substitution = substitutedExpressions.get(expression);
    if (substitution && isSubstitutedOccurrence(expression, substitution)) {
      enter(expression, getSubstitutedRange(expression), () => undefined);
      return;
    }
    walkReplacement(expression, locals);
  };

  const walkReplacement = (expression: Expression, locals: Local | undefined): void => {
    const range = expression.location.range;
    const walkAll = (expressions: Expression[]) => {
      for (const item of expressions) walk(item, locals);
    };
    switch (expression.kind) {
      case "Number":
      case "Decimal":
      case "String":
      case "ExceptAt":
      case "Bracket":
      case "Subexpression":
      case "OperatorReference":
        return;
      case "Label":
      case "Lambda":
        walk(expression.body, bindNames(expression.params, locals));
        return;
      case "EnabledVariable": {
        const entered = walkSubstitutions(expression.substitution, locals);
        enter(expression, getSubstitutedRange(expression.substitution), () => undefined);
        frames.length -= entered;
        return;
      }
      case "Selection":
        if (range === undefined) walk(expression.expression, locals);
        else enter(expression, range, () => walk(expression.expression, locals));
        return;
      case "Let": {
        const inner = bindLocalDefinitions(expression.definitions, locals);
        for (const definition of expression.definitions) {
          if (definition.kind === "Operator" || definition.kind === "Function") {
            letBodies.set(getOpDefBody(definition), expression.body);
          }
        }
        if (!environment.boundSubstitutions.lets.has(expression)) {
          const parent = stack.at(-1) ?? -1;
          const instanced = instancedTops.get(parent) ?? [];
          instancedTops.set(parent, instanced);
          // SANY's LetInNode holds the definitions a LET instance exports, not the copies they call or its substitutions.
          const held = new Map(
            expression.definitions
              .filter(
                (definition) =>
                  definition.name !== SELECTION_NAME &&
                  !isCalledCopy(definition) &&
                  !("isLetSubstitute" in definition),
              )
              .map((definition) => [resolveSynonym(definition.name), definition]),
          );
          const own = [...held.values()].filter((definition) => !isInstantiated(definition));
          for (const name of environment.getLetOrder(own, expression.instances ?? [])) {
            const definition = held.get(name);
            if (definition === undefined) continue;
            const start = coverage.expressions.length;
            walkDefinition({ definition, scope: inner });
            if (!isInstantiated(definition)) continue;
            const tops: number[] = [];
            for (
              let node = start;
              node !== -1 && node < coverage.expressions.length;
              node = coverage.nextSibling[node]
            ) {
              tops.push(node);
            }
            pairTwins(coverage, instanced, tops);
            instanced.push(...tops.filter((node) => coverage.twins[node] === -1));
          }
        }
        walk(expression.body, inner);
        return;
      }
      case "Identifier": {
        if (syntheticIdentifiers.has(expression)) return;
        const resolved = resolve(expression, expression.name, locals);
        const isSubstituted =
          environment.boundSubstitutions.references.has(expression) ||
          (resolved && isSubstitutionDefinition(resolved.definition));
        enter(
          expression,
          (isSubstituted && getSubstitutedRange(expression)) || range,
          () => {
            if (!resolved || isSubstituted) return;
            // SANY's OpArgNode names the constant a configuration substitutes, so CostModelCreator connects no body to it and TLC's lookups in that body fall back.
            const isConfigSubstitute =
              !isLocallyResolved(expression) && environment.substitutions.has(expression.name);
            if (isConfigSubstitute && !hasParams(resolved)) {
              walkConfigSubstitute(expression.name, resolved);
              return;
            }
            const outer = isConfigSubstitute ? stack.splice(0) : [];
            walkDefinition(resolved);
            stack.push(...outer);
          },
          false,
          resolved?.definition,
        );
        return;
      }
      case "Apply": {
        const resolved = resolve(expression, expression.operator, locals);
        const isGenerated =
          untracedExpressions.has(expression) && !expression.resolution?.isSubstitute;
        const operatorBody = isLocallyResolved(expression)
          ? findLocal(locals, expression.operator)?.operatorBody
          : undefined;
        const walkApplication = () => {
          if (resolved && !expression.hasSubstitutedOperator) {
            const isConfigSubstitute =
              !isLocallyResolved(expression) && environment.substitutions.has(expression.operator);
            const operatorBodies = expression.args.map((argument) =>
              getOperatorBody(argument, locals),
            );
            if (isConfigSubstitute) {
              walkConfigSubstitute(expression.operator, resolved, operatorBodies);
            } else walkDefinition(resolved, operatorBodies);
          }
          for (const [index, argument] of expression.args.entries()) {
            if (!syntheticIdentifiers.has(argument)) {
              walkArgument(argument, index, resolved?.definition, locals);
            }
          }
        };
        if (isGenerated) {
          walkApplication();
          return;
        }
        enter(
          expression,
          range,
          (node) => {
            if (operatorBody) {
              const applied = applications.get(operatorBody) ?? [];
              if (!applied.some((other) => isSameRange(coverage.ranges[other], range))) {
                applications.set(operatorBody, [...applied, node]);
              }
            }
            walkApplication();
          },
          false,
          resolved?.definition,
        );
        return;
      }
      case "And":
      case "Or":
        walkJunction(expression, expression.operands.length, range, locals);
        return;
      case "Case":
        enter(expression, range, () => {
          for (const arm of expression.arms)
            enter(undefined, arm.range, () => walkAll([arm.condition, arm.body]), true);
          const other = expression.other;
          if (other) enter(undefined, expression.otherRange, () => walk(other, locals), true);
        });
        return;
      case "Record":
      case "RecordSet":
        enter(expression, range, () => {
          for (const field of expression.fields)
            enter(undefined, field.location.range, () => walk(field.value, locals), true);
        });
        return;
      case "FunctionApplication":
        enter(expression, range, () => {
          walk(expression.function, locals);
          const args = expression.args;
          if (args.length === 1) walk(args[0], locals);
          else enter(undefined, range, () => walkAll(args), true);
        });
        return;
      case "Forall":
      case "Exists":
      case "FunctionConstruction":
        enter(expression, range, () => {
          walk(expression.body, bindNames(getBoundNames(expression.bounds), locals));
          walkAll(getBoundSets(expression.bounds));
        });
        return;
      case "SetMap":
        enter(expression, range, () => {
          walk(expression.expression, bindNames(getBoundNames(expression.bounds), locals));
          walkAll(getBoundSets(expression.bounds));
        });
        return;
      case "SetFilter":
        enter(expression, range, () => {
          walk(expression.predicate, bindNames(getBoundNames([expression.bound]), locals));
          walk(expression.bound.set, locals);
        });
        return;
      case "Choose":
        enter(expression, range, () => {
          const pattern = expression.pattern;
          walk(expression.body, bindNames(getPatternNames(pattern), locals));
          if (expression.set) walk(expression.set, locals);
        });
        return;
      case "UnboundedQuantifier":
        enter(expression, range, () => walk(expression.body, bindNames(expression.names, locals)));
        return;
      case "Except":
        enter(expression, range, () => {
          walk(expression.function, locals);
          // SANY locates an update's $Pair and the $Seq of its selectors both at its ExceptSpec.
          for (const update of expression.updates)
            enter(
              undefined,
              update.range,
              () => {
                enter(
                  undefined,
                  update.range,
                  () => {
                    for (const step of update.path) {
                      if (step.kind !== "Index") continue;
                      if (step.args.length === 1) walkAll(step.args);
                      else enter(undefined, step.tupleRange, () => walkAll(step.args), true);
                    }
                  },
                  true,
                );
                walk(update.value, locals);
              },
              true,
            );
        });
        return;
      case "Prime":
      case "Unchanged":
      case "Enabled":
      case "Always":
      case "Eventually":
        enter(expression, range, () => walk(expression.expression, locals));
        return;
      case "If":
        enter(expression, range, () =>
          walkAll([expression.condition, expression.consequent, expression.alternative]),
        );
        return;
      case "SetEnumeration":
      case "Tuple":
        enter(expression, range, () => walkAll(expression.elements));
        return;
      case "Product":
        enter(expression, range, () => walkAll(expression.factors));
        return;
      case "FunctionSet":
        enter(expression, range, () => walkAll([expression.domain, expression.range]));
        return;
      case "FieldAccess":
        enter(expression, range, () => walk(expression.record, locals));
        return;
      case "BoxAction":
      case "AngleAction":
        enter(expression, range, () => walkAll([expression.action, expression.subscript]));
        return;
      case "WeakFairness":
      case "StrongFairness":
        enter(expression, range, () => walkAll([expression.subscript, expression.action]));
    }
  };

  const getScopeLocals = (scope: Scope | undefined) => {
    const scoped: Definition[] = [];
    for (let node = scope; node; node = node.parent) {
      const definition = letDefinitions.get(node);
      if (definition) scoped.unshift(definition);
    }
    return bindLocalDefinitions(scoped, undefined);
  };

  for (let index = 0; index < coverage.relations.length; index++) {
    const relation = coverage.relations[index];
    applications.clear();
    stack.push(relation.node);
    walk(relation.expression, getScopeLocals(relation.scope));
    stack.pop();
  }
  for (let node = 0; node < coverage.appliedBodies.length; node++) {
    for (const body of coverage.appliedBodies[node] ?? []) {
      const expression = coverage.expressions[body.node];
      if (expression) addChild(coverage, node, expression, body.node);
    }
  }
  const slots = coverage.children.slots.slice();
  for (let slot = 0; slot < slots.length; slot += CHILD_SLOT_WIDTH) {
    if (slots[slot] === 0) continue;
    const child = slots[slot] - 1;
    const expression = coverage.expressions[child];
    const inner = recursions.get(slots[slot + 1]);
    if (!expression || !inner) continue;
    for (const node of inner) addChild(coverage, node, expression, child);
  }
  // Deviation from TLC: OpApplNodeWrapper#get also warns (2776) where it finds a LET this way, a lookup bug it asks users to report.
  for (let index = lets.length - 1; index >= 0; index--) {
    const expression = coverage.expressions[lets[index].node];
    if (expression) addChild(coverage, lets[index].outer, expression, lets[index].node);
  }
};

export const getCoverageNode = (
  coverage: Coverage,
  node: number,
  expression: Expression,
  site = getCoverageSite(coverage, expression),
) => {
  if (node === site.outer) return site.node;
  if (coverage.expressions[node] === expression) return node;
  const slots = coverage.children.slots;
  const child = slots[findChildSlot(slots, node, site.id)];
  return child === 0 ? node : child - 1;
};

// TLC's ActionWrapper#get unwraps one SubstInNode or LetInNode, so the LetInNode an instance's SubstInNode holds is no child.
export const getLazyValueNode = (coverage: Coverage, node: number, expression: Expression) =>
  getCoverageNode(
    coverage,
    node,
    expression.kind === "Let" &&
      coverage.roots[node] === node &&
      getInstanceFrame(expression) === undefined
      ? expression.body
      : expression,
  );

export const countCoverage = (coverage: Coverage, node: number) => {
  for (let item = node; item !== -1; item = coverage.prefixes[item]) coverage.primary[item]++;
  coverage.costs.counted++;
};

export const countArgumentTuple = (coverage: Coverage, node: number, expression: Expression) => {
  if (node >= 0 && coverage.expressions[node] === expression) {
    countCoverage(coverage, coverage.lastChild[node]);
  }
};

export const countSelectorTuple = (
  coverage: Coverage,
  node: number,
  expression: Expression,
  range: SourceRange,
) => {
  if (node < 0 || coverage.expressions[node] !== expression) return;
  for (let pair = coverage.firstChild[node]; pair !== -1; pair = coverage.nextSibling[pair]) {
    const selectors = coverage.firstChild[pair];
    if (selectors === -1) continue;
    for (
      let tuple = coverage.firstChild[selectors];
      tuple !== -1;
      tuple = coverage.nextSibling[tuple]
    ) {
      if (coverage.ranges[tuple] === range) {
        countCoverage(coverage, tuple);
        return;
      }
    }
  }
};

export const runAtCoverageNode = <Result>(
  coverage: Coverage,
  node: number,
  run: () => Result,
): Result => {
  const outer = coverage.current;
  coverage.current = node;
  try {
    return run();
  } finally {
    coverage.current = outer;
  }
};

// Deviation from TLC: OpApplNodeWrapper#get also warns (2776) on each lookup these counts stand for, a lookup bug it asks users to report.
export const runReportedInto = <Result>(
  coverage: Coverage,
  node: number,
  run: () => Result,
): Result => {
  const substitutions = new Set(coverage.substitutionNodes.get(coverage.roots[node])?.values());
  const snapshot: number[] = [];
  const addDescendant = (descendant: number) => {
    if (!substitutions.has(descendant)) {
      snapshot.push(descendant, coverage.primary[descendant], coverage.costs.secondary[descendant]);
    }
  };
  for (let index = -3; index < snapshot.length; index += 3) {
    const parent = index === -3 ? node : snapshot[index];
    for (
      let child = coverage.firstChild[parent];
      child !== -1;
      child = coverage.nextSibling[child]
    ) {
      addDescendant(child);
    }
    for (const body of coverage.appliedBodies[parent] ?? []) addDescendant(body.node);
  }
  try {
    return run();
  } finally {
    for (let index = 0; index < snapshot.length; index += 3) {
      const descendant = snapshot[index];
      coverage.primary[node] += coverage.primary[descendant] - snapshot[index + 1];
      coverage.costs.secondary[node] += coverage.costs.secondary[descendant] - snapshot[index + 2];
      coverage.primary[descendant] = snapshot[index + 1];
      coverage.costs.secondary[descendant] = snapshot[index + 2];
    }
  }
};

export const enterFrames = (
  coverage: Coverage,
  frames: Expression[],
  node: number,
  isCached: boolean,
) => {
  const outer = coverage.frames.at(-1);
  if (outer?.isCached === false && outer.opened === frames) return 0;
  const root = node < 0 ? -1 : coverage.roots[node];
  let entered = 0;
  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index];
    if (!frameSubstitutions.has(frame)) continue;
    coverage.frames.push({
      frame,
      opened: frames,
      root,
      isCached,
      counted: [],
      countedWithoutNext: [],
      values: undefined,
    });
    entered++;
  }
  return entered;
};

const findFrame = (coverage: Coverage, frame: Expression) => {
  for (let index = coverage.frames.length - 1; index >= 0; index--) {
    const entry = coverage.frames[index];
    if (entry.frame === frame) return entry;
  }
  return undefined;
};

export const exitFrames = (coverage: Coverage, entered: number) => {
  coverage.frames.length -= entered;
};

export const getCoverageOrigin = (coverage: Coverage, node: number): CoverageOrigin => ({
  kind: "Coverage",
  node,
  frames: coverage.frames.slice(),
});

export const runAtCoverageOrigin = <Result>(
  coverage: Coverage,
  origin: CoverageOrigin,
  run: () => Result,
): Result => {
  const frames = coverage.frames;
  if (frames.length === 0 && origin.frames.length === 0) {
    return runAtCoverageNode(coverage, origin.node, run);
  }
  coverage.frames = origin.frames.slice();
  try {
    return runAtCoverageNode(coverage, origin.node, run);
  } finally {
    coverage.frames = frames;
  }
};

export const hideFrames = (coverage: Coverage, depth: number) => {
  const frames = coverage.frames;
  const hidden = frames.length - depth;
  for (let index = depth; index < frames.length; index++) coverage.hiddenFrames.push(frames[index]);
  frames.length = depth;
  return hidden;
};

export const restoreFrames = (coverage: Coverage, hidden: number) => {
  const hiddenFrames = coverage.hiddenFrames;
  const start = hiddenFrames.length - hidden;
  for (let index = start; index < hiddenFrames.length; index++) {
    coverage.frames.push(hiddenFrames[index]);
  }
  hiddenFrames.length = start;
};

export const getSubstitutionNode = (
  coverage: Coverage,
  substitution: Substitution,
  isPrimed: boolean,
) => {
  const entry = findFrame(coverage, substitution.frame);
  if (!entry) return -1;
  const substitutionNode = coverage.substitutionNodes.get(entry.root)?.get(substitution) ?? -1;
  if (!entry.isCached || isPrimed) return substitutionNode;
  if (entry.countedWithoutNext.includes(substitution)) return -1;
  if (coverage.nextState === "empty") {
    entry.countedWithoutNext.push(substitution);
    return substitutionNode;
  }
  if (entry.counted.includes(substitution)) return -1;
  entry.counted.push(substitution);
  return substitutionNode;
};

const copyCostModels = (source: Value, target: Value) => {
  if (source === target || typeof source !== "object" || typeof target !== "object") return;
  if (source.kind !== "Function" || target.kind !== "Function") return;
  if (source.range.length !== target.range.length) return;
  target.costModel ??= source.costModel;
  for (let index = 0; index < source.range.length; index++) {
    copyCostModels(source.range[index], target.range[index]);
  }
};

// TLC's LazyValue keeps the value of the first read, and its TupleValue#toFcnRcd charges the cost model of that read.
export const keepSubstituteCosts = (
  coverage: Coverage,
  substitution: Substitution,
  value: Value,
) => {
  if (typeof value !== "object" || value.kind !== "Function") return;
  const entry = findFrame(coverage, substitution.frame);
  if (!entry?.isCached) return;
  const kept = entry.values?.get(substitution);
  if (kept === undefined) (entry.values ??= new Map()).set(substitution, value);
  else copyCostModels(kept, value);
};

export const costCoverage = (coverage: Coverage, value: Value, cost: number) => {
  const node = getValueNode(coverage, value);
  if (node !== undefined) addCost(coverage.costs, node, cost);
};

type CombineSets = (left: Value, right: Value, onDraw: (() => void) | undefined) => Value;

// TLC's SetEnumValue#cup and IntervalValue#cup charge each element of the other set they draw, also one whose membership test fails.
const combineDrawing = (
  coverage: Coverage,
  combine: CombineSets,
  left: Value,
  right: Value,
  other: Value,
  node: number,
) => {
  let drawn = 0;
  try {
    const result = combine(left, right, () => drawn++);
    addCost(coverage.costs, node, getCardinality(other) + 1);
    return result;
  } catch (error) {
    addCost(coverage.costs, node, drawn);
    throw error;
  }
};

export const chargeSetOperation = (
  coverage: Coverage,
  operator: string,
  left: Value,
  right: Value,
  combine: CombineSets,
  node: number | undefined,
): Value => {
  const receiver = isReducibleSet(left)
    ? left
    : operator !== "\\" && isReducibleSet(right)
      ? right
      : undefined;
  const other = receiver === left ? right : left;
  const otherNode =
    operator === "\\cup" && receiver !== undefined && isReducibleSet(other) && !isEmptySet(receiver)
      ? getValueNode(coverage, other)
      : undefined;
  const result =
    otherNode === undefined
      ? combine(left, right, undefined)
      : combineDrawing(coverage, combine, left, right, other, otherNode);
  if (typeof result !== "object") return result;
  if (receiver === undefined) {
    // TLC builds S \cap T and S \ T without a cost model, though their enumerators charge S's and T's.
    const costNode = operator === "\\cup" ? node : undefined;
    return result.kind === "SetOperation"
      ? markStreamedSet(
          createSetOperation(result.operator, result.left, result.right, {
            node: costNode,
            charges: coverage,
            isConverted: false,
          }),
        )
      : result;
  }
  if (operator === "\\cup") {
    if (isEmptySet(receiver)) return result;
    if (!isReducibleSet(other)) {
      const unionNode = getValueNode(coverage, receiver);
      return result.kind === "SetOperation" &&
        (unionNode !== undefined || hasSetCost(coverage, other))
        ? markStreamedSet(
            createSetOperation(result.operator, result.left, result.right, {
              node: unionNode,
              charges: coverage,
              isConverted: false,
            }),
          )
        : result;
    }
  }
  const receiverNode = operator === "\\cup" ? undefined : getValueNode(coverage, receiver);
  if (getValueNode(coverage, result) === receiverNode) return result;
  const isShared =
    result === left || result === right || getValueNode(coverage, result) !== undefined;
  const charged = isShared ? { ...result, costNode: undefined } : result;
  if (receiverNode !== undefined) coverage.values.set(charged, receiverNode);
  return charged;
};

export interface ChargedEnumerator {
  next: () => boolean;
  reset: () => void;
}

const EMPTY_ENUMERATOR: ChargedEnumerator = { next: () => false, reset: () => undefined };

const createListEnumerator = (coverage: ChargeTable, node: number | undefined, size: number) => {
  let position = 0;
  return {
    next: () => {
      if (node !== undefined) addCost(coverage.costs, node, 1);
      return position++ < size;
    },
    reset: () => {
      position = 0;
    },
  };
};

const createProductEnumerator = (
  coverage: ChargeTable,
  node: number | undefined,
  enumerators: ChargedEnumerator[],
): ChargedEnumerator => {
  const advance = () => {
    for (let index = enumerators.length - 1; index > 0; index--) {
      if (enumerators[index].next()) return true;
      enumerators[index].reset();
      enumerators[index].next();
    }
    return enumerators.length > 0 && enumerators[0].next();
  };
  let isDone = !enumerators.every((enumerator) => enumerator.next());
  return {
    next: () => {
      if (isDone) return false;
      if (node !== undefined) addCost(coverage.costs, node, Math.max(enumerators.length, 1));
      isDone = !advance();
      return true;
    },
    reset: () => {
      for (const enumerator of enumerators) {
        enumerator.reset();
        enumerator.next();
      }
      isDone = false;
    },
  };
};

const EMPTY_SIZES: readonly number[] = [0];

const getComponentSizes = (set: CartesianProduct, size: number | undefined) => {
  if (isEmptyProduct(set)) return EMPTY_SIZES;
  // TLC's function set enumerator stops at the first empty range, whatever the domain size.
  if (set.kind === "FunctionSet" && (size === 0 || getStreamedSize(set) === 0)) {
    return EMPTY_SIZES;
  }
  const width =
    set.kind === "FunctionSet"
      ? getEnumeratedDomainSize(set)
      : set.kind === "RecordSet"
        ? set.sets.length
        : set.factors.length;
  // eslint-disable-next-line unicorn/no-new-array
  const sizes = new Array<number>(width);
  let unknown: Value | undefined;
  let unknownCount = 0;
  let isUnsized = false;
  let knownProduct = 1;
  for (let index = 0; index < sizes.length; index++) {
    const component = getProductComponent(set, index);
    const known = getComponentDrawCount(component);
    sizes[index] = known ?? -1;
    if (known !== undefined) {
      knownProduct *= known;
      continue;
    }
    if (unknownCount > 0 && component !== unknown) isUnsized = true;
    if (unknownCount === 0) unknown = component;
    unknownCount++;
  }
  if (unknownCount === 0) return sizes;
  if (isUnsized || size === undefined) return undefined;
  const derived = knownProduct === 0 ? 0 : Math.round((size / knownProduct) ** (1 / unknownCount));
  for (let index = 0; index < sizes.length; index++) {
    if (sizes[index] < 0) sizes[index] = derived;
  }
  return sizes;
};

const createProductSetEnumerator = (
  coverage: ChargeTable,
  set: Value,
  size: number | undefined,
) => {
  if (typeof set !== "object" || !isCartesianProduct(set)) return undefined;
  if (set.cost?.isConverted !== false) return undefined;
  const sizes = computeOnFailure(getComponentSizes, () => null, set, size);
  if (sizes === null) {
    chargeNormalizingDraws(coverage, set);
    return EMPTY_ENUMERATOR;
  }
  if (sizes === undefined) return undefined;
  const empty = sizes.indexOf(0);
  if (shouldCheckProductEmptiness()) {
    isChargedEmpty(coverage, set);
    if (empty >= 0) return EMPTY_ENUMERATOR;
  }
  if (set.kind === "FunctionSet") {
    const domain = getChargedSet(set.domain);
    if (domain) chargeSetEnumeration(coverage, domain);
  }
  if (empty >= 0) {
    for (let index = 0; index <= empty; index++) {
      createEnumerator(coverage, getProductComponent(set, index), sizes[index], false).next();
    }
    return EMPTY_ENUMERATOR;
  }
  const enumerators = sizes.map((componentSize, index) =>
    createEnumerator(coverage, getProductComponent(set, index), componentSize, false),
  );
  return createProductEnumerator(coverage, set.cost.node, enumerators);
};

export const createFilterBaseEnumerator = (coverage: Coverage, set: Value, filterNode: number) => {
  if (typeof set === "object" && coverage.values.get(set) === filterNode) {
    return createListEnumerator(coverage, filterNode, getCardinality(set));
  }
  if (typeof set === "object" && set.kind === "Subset" && set.cost?.isConverted === false) {
    if (getKnownSize(set.base) !== undefined) convertSubsetBase(set, coverage);
    return undefined;
  }
  if (
    typeof set === "object" &&
    (set.kind === "SetOperation" ||
      set.kind === "Union" ||
      set.kind === "Subset" ||
      set.kind === "KSubset" ||
      set.kind === "FilteredSet")
  ) {
    return getSetEnumerator(coverage, set);
  }
  if (isChargedUnenumerable(coverage, set)) return undefined;
  const node = getValueNode(coverage, set);
  if (
    node === undefined ||
    typeof set !== "object" ||
    !isCartesianProduct(set) ||
    set.cost?.isConverted === false
  ) {
    return hasUnsizedDomain(set) ? undefined : createProductSetEnumerator(coverage, set, undefined);
  }
  return createListEnumerator(
    coverage,
    node,
    set.enumerated?.elements.length ?? getCardinality(set),
  );
};

// TLC finds an empty component of a product before it sorts any of them, and a sort can fail.
const isEmptyProduct = (set: ObjectValue) =>
  shouldCheckProductEmptiness() && isCartesianProduct(set) && isEmptySet(set);

const hasUnsizedDomain = (set: Value) =>
  typeof set === "object" &&
  set.kind === "FunctionSet" &&
  !isEmptyProduct(set) &&
  getKnownSize(set.domain) === undefined;

const getKnownSize = (set: Value): number | undefined => {
  if (typeof set !== "object") return undefined;
  if ("isCached" in set && set.isCached && set.enumerated !== undefined) {
    return set.enumerated.elements.length;
  }
  if (isEmptyProduct(set)) return 0;
  switch (set.kind) {
    case "Set":
    case "MixedSet":
    case "Interval":
      return getCardinality(set);
    case "Subset":
      // TLC's SubsetValue#elements sizes the base even when SubsetValue#size would overflow.
      return getKnownSize(set.base) === undefined ? undefined : 2 ** getCardinality(set.base);
    case "KSubset":
      return getKnownSize(set.base) === undefined ? undefined : getCardinality(set);
    case "FilteredSet":
      return set.isCached ? getCardinality(set) : undefined;
    case "FunctionSet": {
      const domainSize = getKnownSize(set.domain);
      // TLC's SetOfFcnsValue#size and its enumerators never read the range when the domain is empty.
      if (domainSize === 0) return 1;
      const draws = domainSize === undefined ? undefined : getComponentDrawCount(set.range);
      return draws === undefined || draws === 0
        ? draws
        : draws ** convertArgumentSet(set.domain).elements.length;
    }
    case "RecordSet":
    case "ProductSet": {
      const components = set.kind === "RecordSet" ? set.sets : set.factors;
      let size = 1;
      for (let index = 0; index < components.length; index++) {
        const draws = getComponentDrawCount(components[index]);
        if (draws === undefined) return undefined;
        size *= draws;
      }
      return size;
    }
    case "SetOperation": {
      if (set.operator !== "\\cup") return set.enumerated?.elements.length;
      const leftSize = getKnownSize(set.left);
      const rightSize = getKnownSize(set.right);
      return leftSize === undefined || rightSize === undefined ? undefined : leftSize + rightSize;
    }
    case "Union": {
      if (getKnownSize(set.base) === undefined) return undefined;
      const sets = getStreamedElements(set.base);
      let size = 0;
      for (let index = 0; index < sets.length; index++) {
        const known = getKnownSize(sets[index]);
        if (known === undefined) return undefined;
        size += known;
      }
      return size;
    }
    default:
      return undefined;
  }
};

// TLC only tests membership in the other set of S \cap T or S \ T, so sizing it would normalize a set TLC leaves unsorted.
const hasKnownSize = (set: Value): boolean => {
  if (typeof set !== "object") return false;
  switch (set.kind) {
    case "Set":
    case "MixedSet":
    case "Interval":
      return true;
    case "Subset":
    case "KSubset":
      return hasKnownSize(set.base);
    case "FilteredSet":
      return set.isCached === true;
    case "FunctionSet":
      return hasKnownSize(set.domain) && hasKnownSize(set.range);
    case "RecordSet":
    case "ProductSet": {
      const components = set.kind === "RecordSet" ? set.sets : set.factors;
      for (let index = 0; index < components.length; index++) {
        if (!hasKnownSize(components[index])) return false;
      }
      return true;
    }
    case "SetOperation":
      return set.isCached === true || (hasKnownSize(set.left) && hasKnownSize(set.right));
    case "Union":
      return set.isCached === true;
    default:
      return false;
  }
};

const getComponentDrawCount = (set: Value) => {
  if (typeof set !== "object") return undefined;
  return isCartesianProduct(set) ? (getStreamedSize(set) ?? getKnownSize(set)) : getKnownSize(set);
};

const openEnumerator = (coverage: ChargeTable, set: Value, size: number | undefined) =>
  size === undefined
    ? getSetEnumerator(coverage, set)
    : createEnumerator(coverage, set, size, false);

const createUnionEnumerator = (
  coverage: ChargeTable,
  set: SetOperationValue,
  size: number | undefined,
): ChargedEnumerator | undefined => {
  if (set.cost?.isConverted !== false) return undefined;
  if (!isTlcEnumerable(set.left) || !isTlcEnumerable(set.right)) return undefined;
  const node = set.cost.node;
  const knownLeft = getComponentDrawCount(set.left);
  const knownRight = getComponentDrawCount(set.right);
  const leftSize =
    knownLeft ?? (size !== undefined && knownRight !== undefined ? size - knownRight : undefined);
  const rightSize =
    knownRight ?? (size !== undefined && knownLeft !== undefined ? size - knownLeft : undefined);
  if (
    (leftSize === undefined && !hasKnownSize(set.left)) ||
    (rightSize === undefined && !hasKnownSize(set.right))
  ) {
    return undefined;
  }
  const left = openEnumerator(coverage, set.left, leftSize);
  const right = openEnumerator(coverage, set.right, rightSize);
  if (left === undefined || right === undefined) return undefined;
  return {
    next: () => {
      if (node !== undefined) addCost(coverage.costs, node, 1);
      return left.next() || right.next();
    },
    reset: () => {
      left.reset();
      right.reset();
    },
  };
};

const createUnionOfSetsEnumerator = (
  coverage: ChargeTable,
  set: UnionValue,
): ChargedEnumerator | undefined => {
  const node = set.cost?.node;
  const baseSize = getKnownSize(set.base);
  if (set.cost?.isConverted !== false || (baseSize === undefined && !hasKnownSize(set.base))) {
    return undefined;
  }
  const sets = getStreamedElements(set.base);
  // eslint-disable-next-line unicorn/no-new-array
  const sizes = new Array<number>(sets.length);
  for (let index = 0; index < sets.length && isTlcEnumerable(sets[index]); index++) {
    const known = getComponentDrawCount(sets[index]);
    if (known === undefined) return undefined;
    sizes[index] = known;
  }
  // TLC's UnionValue enumerator draws a set from the base before it fails on a set that isn't Enumerable.
  const openSet = (index: number) =>
    isTlcEnumerable(sets[index])
      ? createEnumerator(coverage, sets[index], sizes[index], false)
      : undefined;
  const outer = openEnumerator(coverage, set.base, baseSize);
  if (outer === undefined) return undefined;
  let position = 0;
  let inner = outer.next() ? openSet(0) : undefined;
  return {
    next: () => {
      // TLC's UnionValue enumerator recurses into the next set and charges once per frame.
      let frames = 0;
      let isDrawn = false;
      while (inner !== undefined && !isDrawn) {
        isDrawn = inner.next();
        if (isDrawn) frames++;
        else if (outer.next()) {
          position++;
          inner = openSet(position);
          if (inner === undefined) return false;
          frames++;
        } else inner = undefined;
      }
      if (node !== undefined) addCost(coverage.costs, node, frames);
      return isDrawn;
    },
    reset: () => {
      outer.reset();
      position = 0;
      inner = outer.next() ? openSet(0) : undefined;
    },
  };
};

const createIntersectionEnumerator = (
  coverage: ChargeTable,
  set: SetOperationValue,
): ChargedEnumerator | undefined => {
  if (set.cost?.isConverted !== false || isReducibleSet(set.left)) return undefined;
  const isDifference = set.operator === "\\";
  if (!isDifference && isReducibleSet(set.right)) return undefined;
  const drawn = getDrawnSet(set);
  const other = drawn === set.left ? set.right : set.left;
  if (!hasKnownSize(other)) return undefined;
  const enumerator = getSetEnumerator(coverage, drawn);
  if (!enumerator) return undefined;
  const elements = getLazySubsets(drawn) ?? getStreamedElements(drawn);
  let position = 0;
  return {
    next: () => {
      while (enumerator.next()) {
        const element = Array.isArray(elements)
          ? elements[position]
          : getLazySubsetAt(elements, position);
        position++;
        if (coverage.isMember(element, other) !== isDifference) return true;
      }
      return false;
    },
    reset: () => {
      enumerator.reset();
      position = 0;
    },
  };
};

const createOperationEnumerator = (
  coverage: ChargeTable,
  set: SetOperationValue | UnionValue,
  size: number | undefined,
) => {
  if (set.kind === "Union") return createUnionOfSetsEnumerator(coverage, set);
  return set.operator === "\\cup"
    ? createUnionEnumerator(coverage, set, size)
    : createIntersectionEnumerator(coverage, set);
};

const createEnumerator = (
  coverage: ChargeTable,
  set: Value,
  size: number,
  isNormalized: boolean,
): ChargedEnumerator => {
  const node = getValueNode(coverage, set);
  if (isPowerSet(set)) {
    if (set.kind === "Subset" && set.cost?.isConverted) {
      return createListEnumerator(coverage, set.cost.node, size);
    }
    convertSubsetBase(set, coverage);
    return createListEnumerator(coverage, undefined, size);
  }
  if (typeof set === "object" && !isNormalized && set.kind === "FilteredSet") {
    return createListEnumerator(coverage, set.isCached ? node : undefined, size);
  }
  const operation =
    typeof set === "object" && (set.kind === "SetOperation" || set.kind === "Union")
      ? createOperationEnumerator(coverage, set, isNormalized ? undefined : size)
      : undefined;
  const elements = operation ?? createProductSetEnumerator(coverage, set, size);
  if (!elements) return createListEnumerator(coverage, node, size);
  if (!isNormalized) return elements;
  let count = 0;
  while (elements.next()) count++;
  if (node !== undefined) addCost(coverage.costs, node, count);
  return createListEnumerator(coverage, node, size);
};

// TLC's isSubsetEq draws elements until one isn't a member, or once past the end.
export const isChargedSubset = (coverage: Coverage, set: Value, superset: Value) => {
  const result = isStreamedSubset(coverage, set, superset);
  if (result !== undefined) return result;
  const drawn = shareSubsetBase(set, coverage);
  const draws = drawn === set ? openEnumerator(coverage, drawn, getKnownSize(drawn)) : undefined;
  const hasMissing = someStreamedElement(drawn, (element) => {
    draws?.next();
    return !coverage.isMember(element, superset);
  });
  if (!hasMissing) draws?.next();
  return !hasMissing;
};

const getSetEnumerator = (coverage: ChargeTable, set: Value): ChargedEnumerator | undefined => {
  const sets = setTrace.sets;
  sets?.push(set);
  const isOperation =
    typeof set === "object" &&
    (set.kind === "SetOperation" || set.kind === "Union") &&
    set.cost?.isConverted === false;
  const size = isOperation ? undefined : getKnownSize(set);
  const enumerator = isOperation
    ? createOperationEnumerator(coverage, set, undefined)
    : size === undefined
      ? undefined
      : createEnumerator(coverage, set, size, false);
  sets?.pop();
  return enumerator;
};

const chargeSetEnumeration = (coverage: ChargeTable, set: CostedSetValue) => {
  if (drainChargedSet(coverage, set, true) !== undefined) return true;
  if (set.kind === "Subset" && getKnownSize(set.base) !== undefined) getCardinality(set);
  const productSize = isCartesianProduct(set) ? getStreamedSize(set) : undefined;
  const enumerator =
    productSize === undefined
      ? getSetEnumerator(coverage, set)
      : createProductSetEnumerator(coverage, set, productSize);
  if (!enumerator) return false;
  const limit = isPowerSet(set) ? Infinity : getMaximumSetSize();
  let size = 0;
  while (enumerator.next()) {
    if (size === limit) return true;
    size++;
  }
  const node = getValueNode(coverage, set);
  if (node !== undefined) addCost(coverage.costs, node, size);
  return true;
};

const getUnenumerableComponents = (set: Value): Value[] | undefined => {
  if (typeof set !== "object" || (set.kind !== "RecordSet" && set.kind !== "ProductSet")) {
    return undefined;
  }
  const components = set.kind === "RecordSet" ? set.sets : set.factors;
  return components.some(
    (component) =>
      !isTlcEnumerable(component) || getUnenumerableComponents(component) !== undefined,
  )
    ? components
    : undefined;
};

// TLC's SetOfRcdsValue and SetOfTuplesValue enumerators draw the first element of each component until one isn't Enumerable.
const isChargedUnenumerable = (coverage: Coverage, set: Value): boolean => {
  const components = getUnenumerableComponents(set);
  if (components === undefined) return false;
  if (computeOnFailure(isChargedEmpty, () => true, coverage, set)) return true;
  for (const component of components) {
    if (!isTlcEnumerable(component) || isChargedUnenumerable(coverage, component)) break;
    const size = getComponentDrawCount(component) ?? getCardinality(component);
    createEnumerator(coverage, component, size, false).next();
  }
  return true;
};

const getDrawSize = (component: Value) =>
  getComponentDrawCount(component) ?? getCardinality(component);

// TLC's SetOfRcdsValue and SetOfTuplesValue enumerators draw the first element of each component until one fails to normalize.
const chargeSizedComponents = (coverage: ChargeTable, components: readonly Value[]) => {
  for (const component of components) {
    const size = computeOnFailure(getDrawSize, () => undefined, component, undefined);
    if (size === undefined) return component;
    createEnumerator(coverage, component, size, false).next();
  }
  return undefined;
};

const chargeNormalizingDraws = (coverage: ChargeTable, set: Value) => {
  let charged: Value | undefined = set;
  while (
    typeof charged === "object" &&
    (charged.kind === "RecordSet" || charged.kind === "ProductSet")
  ) {
    charged = chargeSizedComponents(
      coverage,
      charged.kind === "RecordSet" ? charged.sets : charged.factors,
    );
  }
};

const chargeFailedConversion = (coverage: Coverage, set: CostedSetValue) => {
  if (set.kind === "FunctionSet") {
    const domain = getChargedSet(set.domain);
    if (domain) {
      const sets = setTrace.sets;
      sets?.push(set);
      isChargedEmpty(coverage, set);
      chargeSetEnumeration(coverage, domain);
      sets?.pop();
    }
  }
  chargeNormalizingDraws(coverage, set);
  return true;
};

const convertCharged = (
  coverage: Coverage,
  set: CostedSetValue,
  convert: (value: Value, isSortedRead: boolean) => SetValue,
  isSortedRead: boolean,
  isCached: boolean,
) => {
  if (isPowerSet(set)) {
    if (set.kind === "KSubset") chargeSize(coverage, set);
    // TLC's SubsetValue#toSetEnum sizes SUBSET S before its elements() sizes S again.
    if (
      set.kind === "KSubset" ||
      getSubsetBaseSize(set, undefined, coverage) <= MAXIMUM_ENUMERATED_SUBSET_BASE
    ) {
      set.enumerated = toFiniteSet(shareSubsetBase(set, coverage));
    }
    const node = set.cost?.node;
    // TLC charges the subsets before it normalizes them, which can fail.
    if (node !== undefined) addCost(coverage.costs, node, toFiniteSet(set).elements.length);
    return convert(set, isSortedRead);
  }
  if (
    drainChargedSet(coverage, set, true, isCached) !== undefined ||
    (isCartesianProduct(set)
      ? computeOnFailure(chargeSetEnumeration, chargeFailedConversion, coverage, set)
      : chargeSetEnumeration(coverage, set))
  ) {
    return convert(set, isSortedRead);
  }
  isChargedUnenumerable(coverage, set);
  const converted = convert(set, isSortedRead);
  const size = converted.elements.length;
  const node = getValueNode(coverage, set);
  const draws = hasUnsizedDomain(set) ? undefined : createProductSetEnumerator(coverage, set, size);
  if (draws === undefined) return converted;
  for (let position = 0; position <= size; position++) draws.next();
  if (node !== undefined) addCost(coverage.costs, node, size);
  return converted;
};

const chargeIsEmpty = (coverage: ChargeTable, set: Value) => {
  const size = getKnownSize(set);
  if (size !== undefined) createEnumerator(coverage, set, size, false).next();
};

// TLC's UnionValue#isFinite enumerates the sets it unites, and the set of functions, records, tuples or sequences asks isEmpty of each component it finds finite.
export const chargeIsFinite = (coverage: Coverage, set: Value): boolean => {
  const sets = setTrace.sets;
  sets?.push(set);
  const isFinite = chargeFiniteCheck(coverage, set);
  sets?.pop();
  return isFinite;
};

const chargeFiniteCheck = (coverage: Coverage, set: Value): boolean => {
  if (typeof set !== "object") return isFiniteSet(set);
  switch (set.kind) {
    case "Union": {
      if (!isTlcEnumerable(set.base)) return isFiniteSet(set);
      stopFirstAttempt();
      const isEveryFinite = everyChargedElement(coverage, set.base, (element) =>
        chargeIsFinite(coverage, element),
      );
      if (isEveryFinite !== undefined) return isEveryFinite;
      const base = shareSubsetBase(set.base, coverage);
      const elements = getStreamedElements(base);
      const enumerator = createEnumerator(coverage, base, elements.length, false);
      for (let index = 0; index < elements.length; index++) {
        enumerator.next();
        if (!chargeIsFinite(coverage, elements[index])) return false;
      }
      enumerator.next();
      return true;
    }
    case "SetOperation":
      if (set.operator === "\\cup") {
        return chargeIsFinite(coverage, set.left) && chargeIsFinite(coverage, set.right);
      }
      if (chargeIsFinite(coverage, set.left)) return true;
      if (!chargeIsFinite(coverage, set.right)) throw createInfiniteCheckError(set);
      return set.operator === "\\cap";
    case "Subset":
      return chargeIsFinite(coverage, set.base);
    case "KSubset":
      return set.size <= 0 || chargeIsFinite(coverage, set.base);
    case "FilteredSet":
      if (!chargeIsFinite(coverage, getFilterInput(set))) throw createInfiniteFilterError(set);
      return true;
    case "SequenceSet":
      return chargeIsFinite(coverage, set.base) && isChargedEmpty(coverage, set.base);
    case "FunctionSet": {
      const isDomainFinite = chargeIsFinite(coverage, set.domain);
      if (isDomainFinite && isChargedEmpty(coverage, set.domain)) return true;
      const isRangeFinite = chargeIsFinite(coverage, set.range);
      if (isRangeFinite && isChargedEmpty(coverage, set.range)) return true;
      if (isDomainFinite && isRangeFinite) return true;
      if (!isRangeFinite) return false;
      return chargeSize(coverage, set.range) === 1;
    }
    case "RecordSet":
    case "ProductSet": {
      const components = set.kind === "RecordSet" ? set.sets : set.factors;
      let isFinite = true;
      for (let index = 0; index < components.length; index++) {
        if (!chargeIsFinite(coverage, components[index])) isFinite = false;
        else if (isChargedEmpty(coverage, components[index])) return true;
      }
      return isFinite;
    }
    default:
      return isFiniteSet(set);
  }
};

const chargeSize = (coverage: ChargeTable, set: Value) => getCardinality(set, undefined, coverage);

export const createChargedEnumerator = (
  coverage: Coverage,
  set: Value,
  list: Value[] | IntervalValue | LazySubsets,
  isNormalized: boolean,
) =>
  createEnumerator(
    coverage,
    set,
    Array.isArray(list)
      ? list.length
      : list.kind === "LazySubsets"
        ? getLazySubsetCount(list)
        : list.high - list.low + 1,
    isNormalized,
  );

const chargeBindings = (enumerators: ChargedEnumerator[]) => {
  enumerators.every((enumerator) => enumerator.next());
  return () => {
    for (let index = 0; index < enumerators.length; index++) {
      if (enumerators[index].next() || index === enumerators.length - 1) return;
      enumerators[index].reset();
      enumerators[index].next();
    }
  };
};

interface ListedBound {
  kind: "Normalized" | "Streamed";
  value: Value;
  elements: Value[] | IntervalValue | LazySubsets;
}

interface DrainedBound {
  kind: "Drained";
  value: Value;
  elements: Value[];
}

export type ChargedBound = ListedBound | DrainedBound;

// TLC's enumerator charges each element it draws before the enumeration fails, where tla-ts lists the elements before it charges them.
export const getChargedElements = <Elements>(
  coverage: Coverage,
  set: Value,
  getElements: () => Elements,
): Elements => {
  try {
    return getElements();
  } catch (error) {
    if (isChargedUnenumerable(coverage, set)) throw error;
    const depth = setTrace.sets?.length ?? 0;
    const isBounded = error instanceof TlaSetBoundError;
    try {
      // TLC's toSetEnum charges every element it lists before the sort that fails here.
      if (!isBounded && typeof set === "object" && isCartesianProduct(set)) {
        chargeSetEnumeration(coverage, set);
      }
      const enumerator =
        typeof set !== "object"
          ? undefined
          : set.kind === "SetOperation"
            ? createIntersectionEnumerator(coverage, set)
            : isBounded
              ? createProductSetEnumerator(coverage, set, undefined)
              : set.kind === "Union"
                ? createUnionOfSetsEnumerator(coverage, set)
                : undefined;
      const limit = isBounded ? getMaximumSetSize() : Infinity;
      for (let kept = 0; kept <= limit && enumerator?.next(); kept++);
    } finally {
      if (setTrace.sets) setTrace.sets.length = depth;
    }
    throw error;
  }
};

export const getChargedBound = (
  coverage: Coverage,
  value: Value,
  kind: ListedBound["kind"],
  getElements: (value: Value) => Value[] | IntervalValue | LazySubsets,
): ChargedBound => {
  const drained = kind === "Normalized" ? drainChargedSet(coverage, value, false) : undefined;
  if (drained !== undefined) return { kind: "Drained", value, elements: drained };
  const drawn =
    kind === "Normalized"
      ? shareOrderedSubsetBase(value, coverage)
      : shareSubsetBase(value, coverage);
  return {
    kind,
    value: drawn,
    elements: getChargedElements(coverage, drawn, () => getElements(drawn)),
  };
};

export const createBoundEnumerator = (coverage: Coverage, bound: ChargedBound) =>
  bound.kind === "Drained"
    ? createListEnumerator(coverage, getValueNode(coverage, bound.value), bound.elements.length)
    : createChargedEnumerator(coverage, bound.value, bound.elements, bound.kind === "Normalized");

export const chargeContexts = (coverage: Coverage, bounds: ChargedBound[]) =>
  chargeBindings(bounds.map((bound) => createBoundEnumerator(coverage, bound)));

export const chargeFunctionConstruction = (
  coverage: ChargeTable,
  node: number,
  sets: Value[],
  knownSize: number | undefined,
  drawn?: number,
) => {
  const sizes =
    sets.length === 1 && knownSize !== undefined
      ? [knownSize]
      : sets.map((set) => getCardinality(set));
  const advance = chargeBindings(
    sets.map((set, index) =>
      typeof set === "object" &&
      (set.kind === "FilteredSet" || set.kind === "SetOperation" || set.kind === "Union")
        ? createListEnumerator(coverage, getValueNode(coverage, set), sizes[index])
        : createEnumerator(coverage, set, sizes[index], false),
    ),
  );
  const size = sizes.reduce((product, setSize) => product * setSize, 1);
  // TLC's FcnParams enumerator draws the next element of several parameters before it returns the current one.
  const advances = drawn === undefined ? size : sets.length > 1 ? drawn : drawn - 1;
  for (let index = 0; index < advances; index++) advance();
  if (node >= 0 && drawn === undefined) addCost(coverage.costs, node, size);
};

const getLeadingZeros = (value: bigint) => {
  const high = Number(value >> 32n);
  return high === 0 ? 32 + Math.clz32(Number(value & 0xffffffffn)) : Math.clz32(high);
};

export const countCoverageVariables = (
  coverage: Coverage,
  state: Value[],
  countedState: Value[] | undefined,
) => {
  for (let variable = 0; variable < state.length; variable++) {
    const value = state[variable];

    if (value === countedState?.[variable]) continue;
    const fingerprint = getTlcFingerprint([value]);
    const register = Number(fingerprint >> BigInt(64 - REGISTER_BITS));
    const rest = BigInt.asUintN(64, (fingerprint << BigInt(REGISTER_BITS)) | (1n << 9n));
    const index = variable * REGISTERS + register;
    coverage.registers[index] = Math.max(coverage.registers[index], getLeadingZeros(rest) + 1);
  }
};

export const getDistinctCount = (coverage: Coverage, variable: number) => {
  const registers = coverage.registers.subarray(variable * REGISTERS, (variable + 1) * REGISTERS);
  const alpha = 0.7213 / (1 + 1.079 / REGISTERS);
  const sum = registers.reduce((total, register) => total + 2 ** -register, 0);
  const estimate = (alpha * REGISTERS * REGISTERS) / sum;
  const zeros = registers.filter((register) => register === 0).length;
  if (estimate <= 2.5 * REGISTERS) {
    return Math.trunc(zeros === 0 ? estimate : REGISTERS * Math.log(REGISTERS / zeros));
  }
  return Math.trunc(
    estimate > 2 ** 64 / 30 ? -(2 ** 64) * Math.log(1 - estimate / 2 ** 64) : estimate,
  );
};

interface Pair {
  primary: number;
  secondary: number;
}

const getFirstPair = (pairs: Pair[], version: TlcVersion) => {
  const capacity = getHashMapCapacity(pairs.length);
  const getBucket = (pair: Pair) =>
    getHashMapBucket(
      version === "1.7.4"
        ? getLongHash(BigInt(pair.primary))
        : (Math.imul(31, 31 + pair.primary) + pair.secondary) | 0,
      capacity,
    );
  return pairs.reduce((first, pair) => (getBucket(pair) < getBucket(first) ? pair : first));
};

const addPair = (pairs: Pair[], pair: Pair) => {
  if (!pairs.some((item) => item.primary === pair.primary && item.secondary === pair.secondary)) {
    pairs.push(pair);
  }
};

const isNodePrimed = (coverage: Coverage, node: number) =>
  coverage.isPrimed[node] || coverage.isUnchanged[node];

const getChildGroups = (coverage: Coverage, group: number[]) => {
  const groups: number[][] = [];
  const addChild = (child: number) => {
    const twin = coverage.twins[child];
    const twins = twin === -1 ? undefined : groups.find((item) => item.includes(twin));
    if (twins) {
      twins.push(child);
      return;
    }
    groups.push([child]);
  };
  for (const node of group) {
    const bodies = coverage.appliedBodies[node];
    const addBodiesAfter = (sibling: number) => {
      for (const body of bodies ?? []) {
        if (body.after === sibling) addChild(body.node);
      }
    };
    addBodiesAfter(-1);
    for (let child = coverage.firstChild[node]; child !== -1; child = coverage.nextSibling[child]) {
      addChild(child);
      addBodiesAfter(child);
    }
  }
  return groups;
};

const getRelationCounts = (coverage: Coverage, relation: CoverageRelation) => {
  const primary = coverage.primary[relation.node];
  const secondary = coverage.costs.secondary[relation.node];
  if (relation.kind === "init") return { distinct: primary, generated: primary + secondary };
  if (relation.kind === "next") return { distinct: secondary, generated: primary };
  if (relation.kind === "constraint") {
    return { distinct: secondary, generated: primary + secondary };
  }
  return { distinct: 0, generated: 0 };
};

const getExpressions = (coverage: Coverage, root: number, version: TlcVersion) => {
  const expressions: CoverageExpression[] = [];
  const subtrees = new Map<number, Pair[]>();
  const getCost = (group: number[]) =>
    group.reduce((total, node) => total + coverage.costs.secondary[node], 0);
  const getOwn = (group: number[]) => ({
    primary: group.reduce((total, node) => total + coverage.primary[node], 0),
    secondary: version === "1.7.4" ? 0 : getCost(group),
  });
  const collect = (group: number[]): Pair[] => {
    const pairs: Pair[] = [];
    const own = getOwn(group);
    if (own.primary > 0 || own.secondary > 0 || isNodePrimed(coverage, group[0])) {
      addPair(pairs, own);
    }
    for (const child of getChildGroups(coverage, group)) {
      for (const pair of collect(child)) addPair(pairs, pair);
    }
    subtrees.set(group[0], pairs);
    return pairs;
  };
  const add = (group: number[], depth: number, count: number, cost: number) => {
    const range = coverage.ranges[group[0]];
    expressions.push({
      location: range ? formatRange(range) : "Unknown location",
      depth,
      count,
      cost,
    });
  };
  const addSelf = (group: number[], depth: number, own: Pair) =>
    add(group, depth, own.primary, version === "1.7.4" ? getCost(group) : own.secondary);
  const print = (group: number[], depth: number) => {
    const children = getChildGroups(coverage, group);
    const collected: Pair[] = [];
    for (const child of children) {
      for (const pair of subtrees.get(child[0]) ?? collect(child)) addPair(collected, pair);
    }
    const own = getOwn(group);
    const isPrimed = isNodePrimed(coverage, group[0]);
    const printChildren = (level: number) => {
      for (const child of children) print(child, level);
    };
    if (coverage.isUnchanged[group[0]]) {
      const changed = collected.filter((pair) => pair.primary !== 0 || pair.secondary !== 0);
      if (changed.length === 0) addSelf(group, depth, own);
      else add(group, depth, Math.max(own.primary, getFirstPair(changed, version).primary), 0);
      return;
    }
    if (collected.length === 0) {
      if (own.primary !== 0 || isPrimed) addSelf(group, depth, own);
      return;
    }
    const isZero = own.primary === 0 && own.secondary === 0;
    if (collected.length === 1) {
      const consistent = collected[0];
      const isConsistentZero = consistent.primary === 0 && consistent.secondary === 0;
      if (consistent.primary < own.primary) {
        addSelf(group, depth, own);
        printChildren(depth + 1);
        return;
      }
      if (!isPrimed && isZero && !isConsistentZero) {
        add(group, depth, consistent.primary, consistent.secondary);
        return;
      }
      if (isZero && isConsistentZero) {
        if (isPrimed) addSelf(group, depth, own);
        printChildren(isPrimed ? depth + 1 : depth);
        return;
      }
      if (own.primary === consistent.primary && own.secondary === consistent.secondary) {
        addSelf(group, depth, own);
        return;
      }
    }
    const isPrinted = !isZero || isPrimed;
    if (isPrinted) addSelf(group, depth, own);
    printChildren(isPrinted ? depth + 1 : depth);
  };
  for (const child of getChildGroups(coverage, [root])) {
    collect(child);
    print(child, 0);
  }
  return expressions;
};

const KIND_ORDER: CoverageKind[] = ["init", "next", "invariant", "constraint", "implied"];

const compareRanges = (left: SourceRange | undefined, right: SourceRange | undefined) => {
  if (!left || !right) return left ? 1 : right ? -1 : 0;
  if (left.module !== right.module) return compareValues(left.module, right.module);
  return (
    left.start.line - right.start.line ||
    left.start.column - right.start.column ||
    left.end.line - right.end.line ||
    left.end.column - right.end.column
  );
};

// Deviation from TLC: CostModelCreator#report keeps one action per location, so it drops all but one action of an instance.
const compareActions = (left: CoverageRelation, right: CoverageRelation) =>
  compareRanges(getPredicateRange(left.expression), getPredicateRange(right.expression)) ||
  compareRanges(left.expression.location.range, right.expression.location.range);

const getReportedRelations = (coverage: Coverage) =>
  KIND_ORDER.flatMap((kind) => {
    const relations = coverage.relations.filter((relation) => relation.kind === kind);
    if (kind !== "next") return relations;
    return relations
      .toSorted(compareActions)
      .filter(
        (relation, index, sorted) =>
          index === 0 || compareActions(sorted[index - 1], relation) !== 0,
      );
  });

export const getCoverageReport = (
  coverage: Coverage,
  environment: Environment,
  variableOrder: number[],
): CoverageReport => ({
  variables: variableOrder.map((index) => {
    const range = environment.variableLocations[index]?.range;
    return {
      label: `${environment.variables[index]} ${range ? formatRange(range) : "Unknown location"}`,
      distinct: getDistinctCount(coverage, index),
    };
  }),
  relations: getReportedRelations(coverage).map((relation) => ({
    kind: relation.kind,
    label: relation.label,
    ...getRelationCounts(coverage, relation),
    expressions: getExpressions(coverage, relation.node, environment.runtime.version),
  })),
});

export const getCoverageCounts = (
  coverage: Coverage,
  kind: CoverageKind,
  expression: Expression,
): [string, number][] | undefined => {
  const node = findCoverageRelation(coverage, kind, expression);
  if (node === undefined) return undefined;
  const primary = coverage.primary[node];
  const secondary = coverage.costs.secondary[node];
  if (kind === "init") {
    return [
      ["generated", primary + secondary],
      ["distinct", primary],
    ];
  }
  if (kind === "next") {
    return [
      ["generated", primary],
      ["distinct", secondary],
    ];
  }
  const child = coverage.firstChild[node];
  return [["count", child === -1 ? primary : coverage.primary[child]]];
};
