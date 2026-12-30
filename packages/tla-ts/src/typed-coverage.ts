import type { Bound, Definition, Expression, LetExpression, OperatorDefinition } from "./ast";
import {
  countCoverage,
  countFingerprint,
  getCoverageNode,
  getCoverageSite,
  getLazyValueNode,
  setCounts,
  type Coverage,
  type CoverageCounts,
} from "./coverage";
import {
  getBuiltinName,
  getStartupValue,
  findGlobalName,
  type Environment,
  type Scope,
} from "./evaluate";
import {
  frameSubstitutions,
  isCalledCopy,
  mapChildren,
  substitutedExpressions,
  substitutionFrames,
  type Substitution,
} from "./instances";
import type { CoveredAction, CoveredCheck } from "./search";
import {
  bindCode,
  bindOperator,
  compileBound,
  compileBounds,
  compileConstant,
  compileStep,
  compileValue,
  expectBool,
  expectType,
  getConstantStatement,
  getDeclarations,
  getInnerTypes,
  getLazyCode,
  getName,
  getNextFrame,
  getPrimedVariable,
  getSizeCode,
  getUsedNames,
  getVariable,
  getVariableCodes,
  getVariableType,
  hasUnassignedPrime,
  inline,
  isNameOrLiteral,
  rejectStreamedBound,
  resolveDefinition,
  resolveType,
  withBinding,
  type Binding,
  type Compiled,
  type Constructed,
  type Frame,
  type LazyDefinition,
  type Loop,
  type Program,
  type TierScope,
  type Type,
} from "./typed-tier";
import { BUILT_IN_OPERATORS } from "./tlc/replay";
import { UNCOUNTED } from "./typed-tier-runtime";
import { isReducibleSet, type Value } from "./values";

interface Block {
  index: number | undefined;
  counts: number[];
  costs: number[];
}

// The cost model that a set's enumeration charges, as TLC's CostModel of a value.
type Origin =
  | { kind: "None" }
  | { kind: "Node"; node: number }
  | { kind: "Lazy" }
  | { kind: "Unknown" };

interface Covered {
  compiled: Compiled | undefined;
  origin: Origin;
  isBuilt: boolean;
}

interface Site {
  node: number;
  block: Block;
  branches: (string | undefined)[][];
  entries: InstanceEntry[];
}

// TLC evaluates the substitutes of an instance once for each entry into an expression of it, but at each use in an action.
interface InstanceEntry {
  frame: Expression;
  block: Block | undefined;
  counted: Set<Substitution>;
}

interface LazyInfo extends Covered {
  depth: number;
}

interface Cover {
  program: Program;
  coverage: Coverage;
  blocks: Block[];
  lazies: Map<Binding, LazyInfo>;
  scopes: Map<Scope, TierScope>;
}

const UNCOMPILED: Compiled = { type: { kind: "Bool", target: undefined }, emit: () => "" };
const NONE: Origin = { kind: "None" };
const LAZY: Origin = { kind: "Lazy" };
const UNKNOWN_ORIGIN: Origin = { kind: "Unknown" };

const createUncounted = (origin: Origin): Covered => ({
  compiled: undefined,
  origin,
  isBuilt: false,
});

const createCover = (program: Program, coverage: Coverage): Cover => ({
  program,
  coverage,
  blocks: [],
  lazies: new Map(),
  scopes: new Map(),
});

const openBlock = (): Block => ({ index: undefined, counts: [], costs: [] });

const isEmptyBlock = (block: Block) => block.counts.length === 0 && block.costs.length === 0;

const getCounter = (cover: Cover, block: Block) => {
  if (isEmptyBlock(block)) return "";
  block.index ??= cover.blocks.push(block) - 1;
  return `CB[${block.index}]++`;
};

const countIn = (cover: Cover, block: Block, compiled: Compiled): Compiled => ({
  type: compiled.type,
  emit: () => {
    const counter = getCounter(cover, block);
    return counter === "" ? compiled.emit() : `(${counter}, ${compiled.emit()})`;
  },
});

const isBoundSubstitute = (environment: Environment, expression: Expression) =>
  environment.boundSubstitutions.references.has(expression) ||
  (expression.kind === "Let" && environment.boundSubstitutions.lets.has(expression));

const getValueOrigin = (value: Value): Origin => {
  if (typeof value !== "object" || value.kind === "ModelValue") return NONE;
  if (value.kind === "Function") {
    return value.range.every((item) => getValueOrigin(item).kind === "None") ? NONE : LAZY;
  }
  return isReducibleSet(value) ? NONE : LAZY;
};

const joinOrigins = (origins: Origin[]): Origin => {
  if (origins.some((origin) => origin.kind === "Lazy")) return LAZY;
  const [first, ...rest] = origins;
  return rest.every(
    (origin) =>
      origin.kind === first.kind &&
      (origin.kind !== "Node" || first.kind !== "Node" || origin.node === first.node),
  )
    ? first
    : UNKNOWN_ORIGIN;
};

const STRICT_BUILTINS = new Set([
  "+",
  "-",
  "*",
  "\\div",
  "%",
  "^",
  "-.",
  "<",
  ">",
  "<=",
  ">=",
  "=<",
  "\\leq",
  "\\geq",
  "=",
  "#",
  "/=",
  "~",
  "\\lnot",
  "\\neg",
  "<=>",
  "\\equiv",
  "..",
  "Len",
  "Head",
  "Tail",
  "Append",
  "SubSeq",
  "\\o",
  "\\circ",
  "Cardinality",
  "DOMAIN",
  ":>",
  "@@",
]);

const resolve = (cover: Cover, covered: Covered, expression: Expression, frame: Frame) =>
  covered.compiled ?? compileValue(cover.program, expression, frame);

const getAtom = (name: string, expression: Expression): Expression => ({
  kind: "Identifier",
  name,
  location: expression.location,
});

interface Atoms {
  scope: TierScope;
  names: string[];
  codes: Compiled[];
}

const bindAtom = (
  cover: Cover,
  atoms: Atoms,
  expression: Expression,
  compiled: Compiled,
): Expression => {
  const name = getName(cover.program, "u");
  atoms.scope = bindCode(atoms.scope, `$${name}`, compiled.type, name);
  atoms.names.push(name);
  atoms.codes.push(compiled);
  return getAtom(`$${name}`, expression);
};

const bindPart = (cover: Cover, atoms: Atoms, expression: Expression, covered: Covered) =>
  covered.compiled ? bindAtom(cover, atoms, expression, covered.compiled) : expression;

const wrapAtoms = (atoms: Atoms, compiled: Compiled): Compiled =>
  atoms.names.length === 0
    ? compiled
    : {
        type: compiled.type,
        emit: () =>
          `((${atoms.names.join(", ")}) => (${compiled.emit()}))(${atoms.codes.map((code) => code.emit()).join(", ")})`,
      };

const getAtomStatements = (atoms: Atoms) =>
  atoms.names.map((name, index) => getConstantStatement(name, atoms.codes[index].emit())).join(" ");

const rejectLazy = (parts: Covered[]) => {
  if (parts.some((part) => part.origin.kind === "Lazy")) throw UNCOUNTED;
};

const visitStrict = (
  cover: Cover,
  expression: Expression,
  frame: Frame,
  site: Site,
  getOrigin: (parts: Covered[]) => Origin,
): Covered => {
  const atoms: Atoms = { scope: frame.scope, names: [], codes: [] };
  const parts: Covered[] = [];
  const mapped = mapChildren(expression, (child) => {
    const covered = visit(cover, child, frame, site);
    parts.push(covered);
    return bindPart(cover, atoms, child, covered);
  });
  const origin = getOrigin(parts);
  if (atoms.names.length === 0) return createUncounted(origin);
  const compiled = compileValue(cover.program, mapped, { ...frame, scope: atoms.scope });
  return { compiled: wrapAtoms(atoms, compiled), origin, isBuilt: false };
};

const getListed = (origin: Origin) => (parts: Covered[]) => {
  rejectLazy(parts);
  return origin;
};

interface Branch extends Covered {
  expression: Expression;
  block: Block;
}

const visitBranch = (
  cover: Cover,
  expression: Expression,
  frame: Frame,
  site: Site,
  block = openBlock(),
): Branch => ({ expression, block, ...visit(cover, expression, frame, { ...site, block }) });

const isCounted = (branch: Branch) => branch.compiled !== undefined || !isEmptyBlock(branch.block);

const compileBranch = (cover: Cover, branch: Branch, frame: Frame) =>
  countIn(cover, branch.block, resolve(cover, branch, branch.expression, frame));

const visitJunction = (
  cover: Cover,
  operands: Expression[],
  joiner: string,
  frame: Frame,
  site: Site,
  isFirstNegated = false,
): Covered => {
  const first = visitBranch(cover, operands[0], frame, site, site.block);
  const rest = operands.slice(1).map((operand) => visitBranch(cover, operand, frame, site));
  const result = { origin: NONE, isBuilt: false };
  if (first.compiled === undefined && !rest.some(isCounted)) {
    return { compiled: undefined, ...result };
  }
  const codes = [
    expectBool(resolve(cover, first, first.expression, frame)),
    ...rest.map((branch) => expectBool(compileBranch(cover, branch, frame))),
  ];
  return {
    compiled: {
      type: codes[0].type,
      emit: () =>
        `(${codes.map((code, index) => `${isFirstNegated && index === 0 ? "!" : ""}(${code.emit()})`).join(joiner)})`,
    },
    ...result,
  };
};

const visitChoice = (
  cover: Cover,
  conditions: Expression[],
  bodies: Expression[],
  frame: Frame,
  site: Site,
): Covered => {
  const tests = conditions.map((condition, index) =>
    visitBranch(cover, condition, frame, site, index === 0 ? site.block : openBlock()),
  );
  const branches = bodies.map((body) => visitBranch(cover, body, frame, site));
  const result = {
    origin: joinOrigins(branches.map((branch) => branch.origin)),
    isBuilt: branches.some((branch) => branch.isBuilt),
  };
  if (
    tests[0].compiled === undefined &&
    !tests.slice(1).some(isCounted) &&
    !branches.some(isCounted)
  ) {
    return { compiled: undefined, ...result };
  }
  const codes = tests.map((test, index) =>
    expectBool(
      index === 0
        ? resolve(cover, test, test.expression, frame)
        : compileBranch(cover, test, frame),
    ),
  );
  const values = branches.map((branch) => compileBranch(cover, branch, frame));
  for (const value of values.slice(1)) expectType(value, values[0].type);
  return {
    compiled: {
      type: values[0].type,
      emit: () =>
        `(${codes.map((code, index) => `(${code.emit()}) ? (${values[index].emit()}) : `).join("")}${values.length > codes.length ? `(${values[codes.length].emit()})` : "H.deopt()"})`,
    },
    ...result,
  };
};

interface CoveredSets {
  replaced: Map<Expression, Expression>;
  atoms: Atoms;
  costs: number[];
}

// TLC's enumerator charges the set it draws from for each element, and once more for the draw that starts it.
const visitSets = (cover: Cover, sets: Expression[], frame: Frame, site: Site): CoveredSets => {
  const atoms: Atoms = { scope: frame.scope, names: [], codes: [] };
  const costs: number[] = [];
  const replaced = new Map<Expression, Expression>();
  // TLC evaluates S once in x, y \in S.
  for (const set of new Set(sets)) {
    const covered = visit(cover, set, frame, site);
    const origin = covered.origin;
    if (
      origin.kind === "Unknown" ||
      origin.kind === "Lazy" ||
      (origin.kind === "Node" && sets.length > 1)
    ) {
      throw UNCOUNTED;
    }
    if (origin.kind === "Node") costs.push(origin.node);
    replaced.set(set, bindPart(cover, atoms, set, covered));
  }
  return { replaced, atoms, costs };
};

const compileCoveredBounds = (cover: Cover, bounds: Bound[], covered: CoveredSets, frame: Frame) =>
  compileBounds(
    cover.program,
    bounds.map((bound) => ({ ...bound, set: covered.replaced.get(bound.set) ?? bound.set })),
    { ...frame, scope: covered.atoms.scope },
    true,
  );

const getSets = (bounds: Bound[]) => bounds.map((bound) => bound.set);

const visitQuantifier = (
  cover: Cover,
  expression: Expression & { kind: "Forall" | "Exists" },
  frame: Frame,
  site: Site,
): Covered => {
  const covered = visitSets(cover, getSets(expression.bounds), frame, site);
  site.block.costs.push(...covered.costs);
  const bounds = compileCoveredBounds(cover, expression.bounds, covered, frame);
  const block = { ...openBlock(), costs: covered.costs.slice() };
  const body = visitBranch(cover, expression.body, bounds.frame, site, block);
  const code = expectBool(compileBranch(cover, body, bounds.frame));
  const isForall = expression.kind === "Forall";
  return {
    compiled: wrapAtoms(covered.atoms, {
      type: code.type,
      emit: () =>
        `(() => { ${bounds.getHeaders()} { if (${isForall ? "!" : ""}(${code.emit()})) return ${!isForall}; } return ${isForall}; })()`,
    }),
    origin: NONE,
    isBuilt: false,
  };
};

const visitLoop = (
  cover: Cover,
  expression: Expression & { kind: "SetFilter" | "SetMap" | "Choose" | "FunctionConstruction" },
  frame: Frame,
  site: Site,
): Covered => {
  const isBuilt = expression.kind === "FunctionConstruction";
  if (expression.kind === "Choose" && expression.set === undefined) throw UNCOUNTED;
  const [body, sets] =
    expression.kind === "SetFilter"
      ? [expression.predicate, [expression.bound.set]]
      : expression.kind === "Choose"
        ? [expression.body, expression.set ? [expression.set] : []]
        : [
            expression.kind === "SetMap" ? expression.expression : expression.body,
            getSets(expression.bounds),
          ];
  const covered = visitSets(cover, sets, frame, site);
  if (expression.kind !== "Choose") site.block.costs.push(...covered.costs);
  const isNode = cover.coverage.expressions[site.node] === expression;
  const block = {
    ...openBlock(),
    costs: isBuilt && isNode ? [...covered.costs, site.node] : covered.costs,
  };
  const atoms = covered.atoms;
  const inner = bindInner(cover, atoms, body, block, site);
  const mapped = mapChildren(expression, (child) =>
    child === body ? inner : (covered.replaced.get(child) ?? child),
  );
  const compiled = compileValue(cover.program, mapped, { ...frame, scope: atoms.scope });
  return {
    compiled: wrapAtoms(atoms, compiled),
    origin:
      isBuilt || expression.kind === "Choose"
        ? UNKNOWN_ORIGIN
        : isNode
          ? { kind: "Node", node: site.node }
          : NONE,
    isBuilt,
  };
};

const bindInner = (
  cover: Cover,
  atoms: Atoms,
  expression: Expression,
  block: Block,
  site: Site,
): Expression => {
  const name = `$${getName(cover.program, "u")}`;
  atoms.scope = withBinding(atoms.scope, name, {
    kind: "Code",
    compiled: UNCOMPILED,
    source: undefined,
    compile: (inner) => {
      const branch = visitBranch(cover, expression, inner, site, {
        ...openBlock(),
        costs: block.costs.slice(),
      });
      rejectLazy([branch]);
      return compileBranch(cover, branch, inner);
    },
  });
  return getAtom(name, expression);
};

const visitExcept = (
  cover: Cover,
  expression: Expression & { kind: "Except" },
  frame: Frame,
  site: Site,
): Covered => {
  if (
    expression.updates.some((update) =>
      update.path.some((step) => step.kind === "Index" && step.args.length > 1),
    )
  ) {
    throw UNCOUNTED;
  }
  const atoms: Atoms = { scope: frame.scope, names: [], codes: [] };
  const values = new Set(expression.updates.map((update) => update.value));
  const mapped = mapChildren(expression, (child) => {
    if (values.has(child) && !isNameOrLiteral(child)) {
      return bindInner(cover, atoms, child, openBlock(), site);
    }
    const covered = visit(cover, child, frame, site);
    rejectLazy([covered]);
    return bindPart(cover, atoms, child, covered);
  });
  const isStatic = atoms.scope === frame.scope;
  return {
    compiled: isStatic
      ? undefined
      : wrapAtoms(atoms, compileValue(cover.program, mapped, { ...frame, scope: atoms.scope })),
    origin: UNKNOWN_ORIGIN,
    isBuilt: true,
  };
};

// TLC evaluates an argument or a LET value once, where the body first uses it.
const bindBranch = (
  cover: Cover,
  bindings: Pick<Expansion, "scope" | "names">,
  definition: OperatorDefinition,
  branch: Branch,
  frame: Frame,
  site: Site,
) => {
  const isBranchCounted = isCounted(branch);
  const value = compileBranch(cover, branch, frame);
  const name = getName(cover.program, "l");
  const isInlined = !isBranchCounted && isNameOrLiteral(branch.expression);
  if (!isInlined) bindings.names.push({ name, value });
  const compiled = isInlined ? value : { type: value.type, emit: () => getLazyCode(name) };
  const binding: Binding = {
    kind: "Code",
    compiled,
    source:
      isBranchCounted || frame.isNext
        ? undefined
        : { kind: "Operator", definition, scope: frame.scope },
  };
  cover.lazies.set(binding, {
    compiled: isBranchCounted ? compiled : undefined,
    origin: branch.origin,
    isBuilt: branch.isBuilt,
    depth: site.branches.length,
  });
  bindings.scope = withBinding(bindings.scope, definition.name, binding);
};

const createDefinition = (
  name: string,
  body: Expression,
  params: OperatorDefinition["params"] = [],
): OperatorDefinition => ({
  kind: "Operator",
  name,
  params,
  body,
  isLocal: true,
  isRecursive: false,
  location: body.location,
});

interface Expansion {
  definition: OperatorDefinition;
  scope: TierScope;
  names: LazyDefinition[];
}

const expand = (
  cover: Cover,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
  site: Site,
): Expansion | undefined => {
  const program = cover.program;
  const binding = frame.scope.get(expression.operator);
  if (binding?.kind === "Code") throw UNCOUNTED;
  const definition = binding?.definition ?? resolveDefinition(program, expression.operator);
  if (definition === undefined) {
    const environment = program.environment;
    if (
      environment.definitions.has(expression.operator) &&
      !environment.substitutions.has(expression.operator)
    ) {
      throw UNCOUNTED;
    }
    return undefined;
  }
  if (definition.isRecursive) throw UNCOUNTED;
  const expansion: Expansion = { definition, scope: binding?.scope ?? new Map(), names: [] };
  for (let index = 0; index < definition.params.length; index++) {
    const param = definition.params[index];
    const argument = expression.args[index];
    if (param.arity > 0 || hasUnassignedPrime(program, argument, frame)) throw UNCOUNTED;
    const branch = visitBranch(cover, argument, frame, site);
    bindBranch(cover, expansion, createDefinition(param.name, argument), branch, frame, site);
  }
  return expansion;
};

const bindDefinitions = (cover: Cover, expression: LetExpression, frame: Frame, site: Site) => {
  const usedNames = getUsedNames(expression);
  const bindings: Pick<Expansion, "scope" | "names"> = { scope: frame.scope, names: [] };
  for (const definition of expression.definitions) {
    if (definition.kind === "Function" || definition.isRecursive || isCalledCopy(definition)) {
      throw UNCOUNTED;
    }
    if (definition.params.length > 0 || !usedNames.has(definition.name)) {
      bindings.scope = bindOperator(bindings.scope, definition);
      continue;
    }
    const node = getLazyValueNode(cover.coverage, site.node, definition.body);
    const inner = { ...frame, scope: bindings.scope };
    const branch = visitBranch(cover, definition.body, inner, { ...site, node });
    bindBranch(cover, bindings, definition, branch, inner, site);
  }
  return bindings;
};

const bindOperators = (expression: LetExpression, scope: TierScope) =>
  expression.definitions.reduce<TierScope>((current, definition) => {
    if (definition.kind === "Function" || definition.isRecursive) throw UNCOUNTED;
    return bindOperator(current, definition);
  }, scope);

const wrapNames = (names: LazyDefinition[], compiled: Compiled): Compiled =>
  names.length === 0
    ? compiled
    : {
        type: compiled.type,
        emit: () => `(() => { ${getDeclarations(names)} return ${compiled.emit()}; })()`,
      };

// TLC's LazyValue forgets a value that it computed after the step assigned a variable that another branch assigns again.
const isReevaluated = (frame: Frame, branches: Site["branches"]) =>
  branches.length > 0 && branches[0].some((code, index) => code !== frame.primed[index]);

const visitIdentifier = (
  cover: Cover,
  expression: Expression & { kind: "Identifier" },
  frame: Frame,
  site: Site,
): Covered => {
  const program = cover.program;
  const name = expression.name;
  const binding = frame.scope.get(name);
  if (binding?.kind === "Code") {
    const lazy = cover.lazies.get(binding);
    if (lazy === undefined) return createUncounted(UNKNOWN_ORIGIN);
    if (lazy.compiled === undefined) return lazy;
    if (frame.isNext || isReevaluated(frame, site.branches.slice(lazy.depth))) throw UNCOUNTED;
    return lazy;
  }
  const environment = program.environment;
  const visitBody = (definition: Definition, scope: TierScope) =>
    inline(program, definition, () => visit(cover, definition.body, { ...frame, scope }, site));
  if (binding) {
    if (binding.definition.params.length > 0) throw UNCOUNTED;
    return visitBody(binding.definition, binding.scope);
  }
  const global = findGlobalName(name, environment);
  if (global?.kind === "Variable") return createUncounted(UNKNOWN_ORIGIN);
  if (global?.kind === "Value") return createUncounted(getValueOrigin(global.value));
  if (global?.kind === "Definition") {
    const definition = global.definition;
    const startup = getStartupValue(definition, environment);
    if (startup !== undefined) return createUncounted(getValueOrigin(startup));
    if (definition.kind === "Function" || definition.params.length > 0) throw UNCOUNTED;
    return visitBody(definition, new Map());
  }
  return createUncounted(name === "BOOLEAN" ? NONE : LAZY);
};

const isDrawnMember = (cover: Cover, expression: Expression, scope: TierScope): boolean => {
  const environment = cover.program.environment;
  switch (expression.kind) {
    case "FunctionSet":
      return isDrawnMember(cover, expression.range, scope);
    case "RecordSet":
      return expression.fields.some((field) => isDrawnMember(cover, field.value, scope));
    case "SetEnumeration":
    case "SetFilter":
    case "SetMap":
      return false;
    case "Apply": {
      const operator = getBuiltinName(expression.operator, environment);
      if (scope.has(expression.operator) || resolveDefinition(cover.program, expression.operator)) {
        return true;
      }
      return operator === "Seq"
        ? isDrawnMember(cover, expression.args[0], scope)
        : operator !== "..";
    }
    case "Identifier": {
      const binding = scope.get(expression.name);
      if (binding) {
        const source = binding.kind === "Code" ? binding.source : binding;
        return source === undefined
          ? false
          : isDrawnMember(cover, source.definition.body, source.scope);
      }
      const global = findGlobalName(expression.name, environment);
      if (global?.kind === "Value") return isDrawnValue(global.value);
      if (global?.kind !== "Definition") return false;
      const startup = getStartupValue(global.definition, environment);
      return startup === undefined
        ? isDrawnMember(cover, global.definition.body, new Map())
        : isDrawnValue(startup);
    }
    default:
      return true;
  }
};

const isDrawnValue = (value: Value): boolean => {
  if (typeof value !== "object") return true;
  switch (value.kind) {
    case "Set":
    case "Interval":
    case "MixedSet":
      return false;
    case "FunctionSet":
      return isDrawnValue(value.range);
    case "RecordSet":
      return value.sets.some(isDrawnValue);
    case "ProductSet":
      return value.factors.some(isDrawnValue);
    default:
      return true;
  }
};

const visitUnion = (
  cover: Cover,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
  site: Site,
): Covered => {
  const program = cover.program;
  const [receiver, other] = expression.args;
  const [left, right] = expression.args.map((argument) => visit(cover, argument, frame, site));
  const isLazy = left.origin.kind === "Lazy" || right.origin.kind === "Lazy";
  if (!isLazy && right.origin.kind === "Unknown") throw UNCOUNTED;
  const node = !isLazy && right.origin.kind === "Node" ? right.origin.node : undefined;
  const isSingle = right.compiled === undefined && isSingleton(other);
  const atoms: Atoms = { scope: frame.scope, names: [], codes: [] };
  const args =
    node === undefined
      ? [bindPart(cover, atoms, receiver, left), bindPart(cover, atoms, other, right)]
      : [
          bindAtom(cover, atoms, receiver, resolve(cover, left, receiver, frame)),
          isSingle ? other : bindAtom(cover, atoms, other, resolve(cover, right, other, frame)),
        ];
  if (atoms.names.length === 0) return createUncounted(isLazy ? LAZY : NONE);
  const compiled = compileValue(program, { ...expression, args }, { ...frame, scope: atoms.scope });
  if (node === undefined) {
    return { compiled: wrapAtoms(atoms, compiled), origin: isLazy ? LAZY : NONE, isBuilt: false };
  }
  const [receiverName, otherName] = atoms.names;
  const charge = { ...openBlock(), costs: isSingle ? [node, node] : [node] };
  const drawn = { ...openBlock(), costs: [node] };
  return {
    compiled: wrapAtoms(atoms, {
      type: compiled.type,
      emit: () => {
        const draws = isSingle
          ? ""
          : `, ${getCounter(cover, drawn).replace("++", "")} += ${getSizeCode(program, compiled.type, otherName)}`;
        return `(${getSizeCode(program, compiled.type, receiverName)} !== 0 && (${getCounter(cover, charge)}${draws}), ${compiled.emit()})`;
      },
    }),
    origin: UNKNOWN_ORIGIN,
    isBuilt: false,
  };
};

const isSingleton = (
  expression: Expression | undefined,
): expression is Expression & { kind: "SetEnumeration" } =>
  expression?.kind === "SetEnumeration" && expression.elements.length === 1;

const visitMembership = (
  cover: Cover,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
  site: Site,
): Covered =>
  visitStrict(cover, expression, frame, site, (parts) => {
    if (
      parts[0].origin.kind === "Lazy" ||
      (parts[1].origin.kind === "Lazy" &&
        (parts[1].compiled || isDrawnMember(cover, expression.args[1], frame.scope)))
    ) {
      throw UNCOUNTED;
    }
    return NONE;
  });

const visitApply = (
  cover: Cover,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
  site: Site,
): Covered => {
  const program = cover.program;
  const environment = program.environment;
  const args = expression.args;
  const expansion = expand(cover, expression, frame, site);
  if (expansion) {
    const covered = inline(program, expansion.definition, () =>
      visit(cover, expansion.definition.body, { ...frame, scope: expansion.scope }, site),
    );
    return covered.compiled
      ? { ...covered, compiled: wrapNames(expansion.names, covered.compiled) }
      : covered;
  }
  const global = environment.substitutions.has(expression.operator)
    ? findGlobalName(expression.operator, environment)
    : undefined;
  if (global !== undefined) throw UNCOUNTED;
  const operator = getBuiltinName(expression.operator, environment);
  if (args.length === 2) {
    if (operator === "=>") return visitJunction(cover, args, " || ", frame, site, true);
    if (operator === "/\\") return visitJunction(cover, args, " && ", frame, site);
    if (operator === "\\/") return visitJunction(cover, args, " || ", frame, site);
    if (operator === "\\cup" || operator === "\\union") {
      return visitUnion(cover, expression, frame, site);
    }
    if (operator === "\\in" || operator === "\\notin") {
      return visitMembership(cover, expression, frame, site);
    }
    if (operator === "\\cap" || operator === "\\" || operator === "\\intersect") {
      return visitStrict(cover, expression, frame, site, (parts) => {
        const [left, right] = parts.map((part) => part.origin);
        if (left.kind === "Lazy") return LAZY;
        if (right.kind === "Lazy" && isDrawnMember(cover, args[1], frame.scope)) throw UNCOUNTED;
        return left;
      });
    }
    if (operator === "\\subseteq") {
      return visitStrict(cover, expression, frame, site, (parts) => {
        rejectLazy(parts);
        if (parts[0].origin.kind !== "None") throw UNCOUNTED;
        return NONE;
      });
    }
  }
  if (operator === "Seq") return visitStrict(cover, expression, frame, site, () => LAZY);
  if (!STRICT_BUILTINS.has(operator)) throw UNCOUNTED;
  return visitStrict(cover, expression, frame, site, getListed(NONE));
};

const enterInstances = (expression: Expression, entries: InstanceEntry[], block?: Block) => {
  const entered = (substitutionFrames.get(expression) ?? []).filter(
    (frame) => frameSubstitutions.has(frame) && !entries.some((entry) => entry.frame === frame),
  );
  return entered.map((frame): InstanceEntry => ({ frame, block, counted: new Set() }));
};

const visit = (cover: Cover, expression: Expression, frame: Frame, site: Site): Covered => {
  if (isBoundSubstitute(cover.program.environment, expression)) throw UNCOUNTED;
  const entered = enterInstances(expression, site.entries, site.block);
  if (entered.length > 0) {
    return visitCounted(cover, expression, frame, {
      ...site,
      entries: [...site.entries, ...entered],
    });
  }
  const substitution = substitutedExpressions.get(expression);
  if (
    substitution === undefined ||
    substitutionFrames.get(expression)?.some((item) => frameSubstitutions.has(item))
  ) {
    return visitCounted(cover, expression, frame, site);
  }
  if (substitution.replacement === expression) {
    return visitSubstitutes(cover, expression, frame, site, [substitution]);
  }
  const replaced = (substitutionFrames.get(expression) ?? []).flatMap((item) => {
    const outer = substitutedExpressions.get(item);
    return outer && outer.replacement !== item ? [outer] : [];
  });
  return visitSubstitutes(cover, expression, frame, countOwn(cover, expression, site), [
    ...replaced,
    substitution,
  ]);
};

const visitSubstitutes = (
  cover: Cover,
  expression: Expression,
  frame: Frame,
  site: Site,
  substitutions: Substitution[],
): Covered => {
  const coverage = cover.coverage;
  let covered: Covered | undefined;
  for (const substitution of substitutions) {
    const entry = site.entries.findLast((item) => item.frame === substitution.frame);
    const node = coverage.substitutionNodes.get(coverage.roots[site.node])?.get(substitution) ?? -1;
    const block = openBlock();
    const inner = countOwn(cover, substitution.replacement, { ...site, node, block });
    if (substitution === substitutions[substitutions.length - 1]) {
      covered = visitUncounted(cover, expression, frame, inner);
      if (covered.compiled || covered.origin.kind === "Node") throw UNCOUNTED;
    }
    if (entry === undefined || node === -1 || isEmptyBlock(block)) continue;
    if (entry.block !== undefined && !frame.isNext) {
      if (entry.counted.has(substitution)) continue;
      if (entry.block !== site.block) throw UNCOUNTED;
      entry.counted.add(substitution);
    }
    site.block.counts.push(...block.counts);
    site.block.costs.push(...block.costs);
  }
  if (covered === undefined) throw UNCOUNTED;
  return covered;
};

const countOwn = (cover: Cover, expression: Expression, site: Site): Site => {
  if (site.node < 0 || !getCoverageSite(cover.coverage, expression).isCovered) return site;
  const node = getCoverageNode(cover.coverage, site.node, expression);
  site.block.counts.push(node);
  return { ...site, node };
};

const visitCounted = (cover: Cover, expression: Expression, frame: Frame, site: Site) =>
  visitUncounted(cover, expression, frame, countOwn(cover, expression, site));

const visitUncounted = (
  cover: Cover,
  expression: Expression,
  frame: Frame,
  site: Site,
): Covered => {
  const program = cover.program;
  const coverage = cover.coverage;
  const known = program.environment.bodyValues.get(expression);
  if (known !== undefined) {
    return createUncounted(getValueOrigin(known));
  }
  switch (expression.kind) {
    case "Number":
    case "String":
      return createUncounted(NONE);
    case "ExceptAt":
      return createUncounted(UNKNOWN_ORIGIN);
    case "Identifier":
      return visitIdentifier(cover, expression, frame, site);
    case "Apply":
      return visitApply(cover, expression, frame, site);
    case "And":
      return visitJunction(cover, expression.operands, " && ", frame, site);
    case "Or":
      return visitJunction(cover, expression.operands, " || ", frame, site);
    case "If":
      return visitChoice(
        cover,
        [expression.condition],
        [expression.consequent, expression.alternative],
        frame,
        site,
      );
    case "Case":
      return visitChoice(
        cover,
        expression.arms.map((arm) => arm.condition),
        [
          ...expression.arms.map((arm) => arm.body),
          ...(expression.other ? [expression.other] : []),
        ],
        frame,
        site,
      );
    case "Let": {
      const bound = bindDefinitions(cover, expression, frame, site);
      const body = visit(cover, expression.body, { ...frame, scope: bound.scope }, site);
      return body.compiled ? { ...body, compiled: wrapNames(bound.names, body.compiled) } : body;
    }
    case "Forall":
    case "Exists":
      return visitQuantifier(cover, expression, frame, site);
    case "SetFilter":
    case "SetMap":
    case "Choose":
    case "FunctionConstruction":
      return visitLoop(cover, expression, frame, site);
    case "Except":
      return visitExcept(cover, expression, frame, site);
    case "SetEnumeration":
      return visitStrict(
        cover,
        expression,
        frame,
        site,
        getListed(
          coverage.expressions[site.node] === expression ? { kind: "Node", node: site.node } : NONE,
        ),
      );
    case "Tuple":
    case "Record":
    case "FieldAccess":
      return visitStrict(cover, expression, frame, site, getListed(UNKNOWN_ORIGIN));
    case "FunctionApplication": {
      if (expression.args.length > 1 && coverage.expressions[site.node] === expression) {
        site.block.counts.push(coverage.lastChild[site.node]);
      }
      return visitStrict(cover, expression, frame, site, (parts) => {
        rejectLazy(parts);
        if (parts[0].isBuilt) throw UNCOUNTED;
        return UNKNOWN_ORIGIN;
      });
    }
    case "RecordSet":
    case "FunctionSet":
      return visitStrict(cover, expression, frame, site, () => LAZY);
    case "Prime":
      return visit(
        cover,
        expression.expression,
        expression.expression.kind === "Identifier" &&
          getVariable(program, expression.expression, frame.scope) !== undefined
          ? frame
          : getNextFrame(frame),
        site,
      );
    default:
      throw UNCOUNTED;
  }
};

const compileCovered = (cover: Cover, expression: Expression, frame: Frame, site: Site) =>
  resolve(cover, visit(cover, expression, frame, site), expression, frame);

interface Tail {
  emit: () => string;
  getProduced: () => Block;
}

interface Item {
  kind: "Predicate" | "Unchanged";
  expression: Expression;
  scope: TierScope;
  node: number;
  inlining: Definition[];
  loop: Loop | undefined;
  entries: InstanceEntry[];
}

interface Walk {
  relation: number;
  primed: (string | undefined)[];
  block: Block;
  branches: (string | undefined)[][];
  rest: Item[];
}

const enter = (cover: Cover, block: Block, code: string) => {
  const counter = getCounter(cover, block);
  return counter === "" ? code : `${counter}; ${code}`;
};

const trackProduced = (cover: Cover, emit: () => string): Tail => {
  const produced = openBlock();
  return {
    emit: () => {
      const code = emit();
      const counter = getCounter(cover, produced);
      if (counter === "") return code;
      const name = getName(cover.program, "p");
      return `{ const ${name} = CP; ${code} if (CP !== ${name}) ${counter}; }`;
    },
    getProduced: () => produced,
  };
};

// TLC counts a conjunct of an action when the step goes on from it to a successor.
const countProduced = (tail: Tail, node: number) => {
  tail.getProduced().counts.push(node);
  return tail;
};

const compileGuard = (cover: Cover, guard: Compiled, walk: Walk): Tail => {
  const block = openBlock();
  const condition = expectBool(guard);
  const tail = compileItems(cover, { ...walk, block });
  return {
    emit: () => `if (${condition.emit()}) { ${enter(cover, block, tail.emit())} }`,
    getProduced: tail.getProduced,
  };
};

const getItemFrame = (cover: Cover, item: Item, primed: (string | undefined)[]): Frame => ({
  scope: item.scope,
  primed,
  variables: getVariableCodes(cover.program),
  isNext: false,
  loop: item.loop,
});

const compileItems = (cover: Cover, walk: Walk): Tail => {
  const program = cover.program;
  const [item, ...rest] = walk.rest;
  if (item === undefined) {
    const emit = compileStep(program, [], walk.primed, "Next");
    const produced = openBlock();
    walk.block.counts.push(walk.relation);
    return {
      emit: () => `CP++; ${emit()} ${getCounter(cover, produced)};`,
      getProduced: () => produced,
    };
  }
  const next = { ...walk, rest };
  if (item.kind === "Unchanged") return compileUnchanged(cover, item, next);
  // TLC with warnings on evaluates the rest of a step without branching once every variable is assigned.
  if (
    program.environment.runtime.isWarningEnabled &&
    walk.primed.every((code) => code !== undefined)
  ) {
    const frame = getItemFrame(cover, item, walk.primed);
    const site = { ...walk, node: item.node, entries: item.entries };
    return compileGuard(cover, compileCovered(cover, item.expression, frame, site), next);
  }
  return compileItem(cover, item, next);
};

const compileUnchanged = (cover: Cover, item: Item, walk: Walk): Tail => {
  const program = cover.program;
  const expression = item.expression;
  if (isBoundSubstitute(program.environment, expression)) throw UNCOUNTED;
  const node = getCoverageNode(cover.coverage, item.node, expression);
  const index = getVariable(program, expression, item.scope);
  if (index !== undefined) {
    const code = walk.primed[index];
    if (code === undefined) {
      const primed = walk.primed.with(index, getVariableCodes(program)[index]);
      return countProduced(compileItems(cover, { ...walk, primed }), node);
    }
    const isSame = compileValue(
      program,
      {
        kind: "Apply",
        operator: "=",
        args: [{ kind: "Prime", expression, location: expression.location }, expression],
        location: expression.location,
      },
      getItemFrame(cover, item, walk.primed),
    );
    const tail = countProduced(compileItems(cover, walk), node);
    return {
      emit: () => `if (!(${isSame.emit()})) H.deopt(); ${tail.emit()}`,
      getProduced: tail.getProduced,
    };
  }
  if (expression.kind === "Tuple") {
    const elements = expression.elements.map((element) => ({ ...item, expression: element, node }));
    const tail = compileItems(cover, { ...walk, rest: [...elements, ...walk.rest] });
    return elements.length === 0 ? countProduced(tail, node) : tail;
  }
  if (expression.kind !== "Identifier" || item.scope.has(expression.name)) throw UNCOUNTED;
  const definition = resolveDefinition(program, expression.name);
  if (
    definition === undefined ||
    definition.params.length > 0 ||
    getStartupValue(definition, program.environment) !== undefined
  ) {
    throw UNCOUNTED;
  }
  return compileUnchanged(
    cover,
    { ...item, expression: definition.body, scope: new Map(), node },
    walk,
  );
};

const compileItem = (cover: Cover, outer: Item, walk: Walk): Tail => {
  const item = {
    ...outer,
    entries: [...outer.entries, ...enterInstances(outer.expression, outer.entries)],
  };
  const program = cover.program;
  const environment = program.environment;
  const coverage = cover.coverage;
  const expression = item.expression;
  if (isBoundSubstitute(environment, expression) || substitutedExpressions.has(expression)) {
    throw UNCOUNTED;
  }
  const node = getCoverageNode(coverage, item.node, expression);
  const frame = getItemFrame(cover, item, walk.primed);
  const site = { node, block: walk.block, branches: walk.branches, entries: item.entries };
  const goOn = (inner: Expression, changes: Partial<Item>, innerWalk = walk) =>
    compileItem(cover, { ...item, node, expression: inner, ...changes }, innerWalk);
  const enterDefinition = (definition: Definition, scope: TierScope) => {
    if (item.inlining.includes(definition)) throw UNCOUNTED;
    return goOn(definition.body, {
      scope,
      inlining: [...item.inlining, definition],
    });
  };
  // TLC's getNextStates evaluates an operator that it doesn't enter without counting the operator itself.
  const holdUncounted = () =>
    countProduced(
      compileGuard(
        cover,
        resolve(cover, visitUncounted(cover, expression, frame, site), expression, frame),
        walk,
      ),
      node,
    );
  const hold = () =>
    countProduced(compileGuard(cover, compileCovered(cover, expression, frame, site), walk), node);
  const branchOn = (
    condition: Expression,
    consequent: (inner: Walk) => Tail,
    alternative: (inner: Walk) => Tail,
  ): Tail => {
    const test = expectBool(compileCovered(cover, condition, frame, site));
    const blocks = [openBlock(), openBlock()];
    const tails = [
      consequent({ ...walk, block: blocks[0] }),
      alternative({ ...walk, block: blocks[1] }),
    ];
    return trackProduced(
      cover,
      () =>
        `if (${test.emit()}) { ${enter(cover, blocks[0], tails[0].emit())} } else { ${enter(cover, blocks[1], tails[1].emit())} }`,
    );
  };
  const getOperandNode = (
    operands: Expression[],
    isBulleted: boolean | undefined,
    index: number,
  ) => {
    let operandNode = node;
    if (isBulleted || operands.length === 2) return operandNode;
    for (let position = operands.length - 1; position > Math.max(index, 1); position--) {
      operandNode = coverage.prefixes[operandNode];
    }
    return operandNode;
  };
  switch (expression.kind) {
    case "Let":
      return goOn(expression.body, { scope: bindOperators(expression, item.scope) });
    case "And": {
      const operands = expression.operands;
      const items = operands.map((operand, index) => ({
        ...item,
        expression: operand,
        node: getOperandNode(operands, expression.isBulleted, index),
      }));
      return compileItem(cover, items[0], { ...walk, rest: [...items.slice(1), ...walk.rest] });
    }
    case "Or": {
      const operands = expression.operands;
      const branches = [...walk.branches, walk.primed];
      // TLC stops at a violation in one operand before it counts the next.
      const blocks = operands.map(openBlock);
      const tails = operands.map((operand, index) =>
        goOn(
          operand,
          { node: getOperandNode(operands, expression.isBulleted, index) },
          { ...walk, block: blocks[index], branches },
        ),
      );
      return trackProduced(cover, () =>
        tails.map((tail, index) => `{ ${enter(cover, blocks[index], tail.emit())} }`).join(" "),
      );
    }
    case "Exists": {
      const covered = visitSets(cover, getSets(expression.bounds), frame, site);
      walk.block.costs.push(...covered.costs);
      const bounds = compileCoveredBounds(cover, expression.bounds, covered, frame);
      const block = { ...openBlock(), costs: covered.costs.slice() };
      const tail = goOn(
        expression.body,
        { scope: bounds.scope, loop: bounds.frame.loop },
        { ...walk, block, branches: [...walk.branches, walk.primed] },
      );
      return trackProduced(cover, () => {
        const consts = getAtomStatements(covered.atoms);
        const body = tail.emit();
        return `{ ${consts} ${bounds.getHeaders()} { ${enter(cover, block, body)} } }`;
      });
    }
    case "If":
      return branchOn(
        expression.condition,
        (inner) => goOn(expression.consequent, {}, inner),
        (inner) => goOn(expression.alternative, {}, inner),
      );
    case "Unchanged":
      return compileUnchanged(
        cover,
        { ...item, kind: "Unchanged", node, expression: expression.expression },
        walk,
      );
    case "FunctionApplication":
      return holdUncounted();
    case "Identifier": {
      const binding = item.scope.get(expression.name);
      if (binding?.kind === "Code") {
        if (cover.lazies.has(binding)) throw UNCOUNTED;
        return holdUncounted();
      }
      if (binding) {
        if (binding.definition.params.length > 0) throw UNCOUNTED;
        return enterDefinition(binding.definition, binding.scope);
      }
      const definition = resolveDefinition(program, expression.name);
      return definition &&
        definition.params.length === 0 &&
        getStartupValue(definition, environment) === undefined
        ? enterDefinition(definition, new Map())
        : holdUncounted();
    }
    case "Apply": {
      const args = expression.args;
      if (args.length === 2 && (expression.operator === "=" || expression.operator === "\\in")) {
        const index = getPrimedVariable(program, args[0], item.scope);
        return index === undefined
          ? hold()
          : compileAssignment(cover, expression, index, frame, site, walk);
      }
      if (expression.operator === "=>") {
        return branchOn(
          args[0],
          (inner) => goOn(args[1], {}, inner),
          (inner) => countProduced(compileItems(cover, inner), node),
        );
      }
      const expansion = expand(cover, expression, frame, site);
      if (expansion === undefined) {
        return BUILT_IN_OPERATORS.has(expression.operator) ? hold() : holdUncounted();
      }
      const tail = enterDefinition(expansion.definition, expansion.scope);
      return {
        emit: () => `{ ${getDeclarations(expansion.names)} ${tail.emit()} }`,
        getProduced: tail.getProduced,
      };
    }
    default:
      throw UNCOUNTED;
  }
};

const compileAssignment = (
  cover: Cover,
  expression: Expression & { kind: "Apply" },
  index: number,
  frame: Frame,
  site: Site,
  walk: Walk,
): Tail => {
  const program = cover.program;
  const source = expression.args[1];
  const covered = visit(cover, source, frame, site);
  if (covered.origin.kind === "Lazy" && expression.operator === "=") throw UNCOUNTED;
  if (walk.primed[index] !== undefined) {
    if (expression.operator !== "=") throw UNCOUNTED;
    const atoms: Atoms = { scope: frame.scope, names: [], codes: [] };
    const value = bindPart(cover, atoms, source, covered);
    const guard = compileValue(
      program,
      { ...expression, args: [expression.args[0], value] },
      { ...frame, scope: atoms.scope },
    );
    return countProduced(compileGuard(cover, wrapAtoms(atoms, guard), walk), site.node);
  }
  const name = getName(program, "n");
  const type = getVariableType(program, index);
  const primed = walk.primed.with(index, name);
  if (expression.operator === "=") {
    const value = expectType(resolve(cover, covered, source, frame), type);
    const tail = countProduced(compileItems(cover, { ...walk, primed }), site.node);
    return {
      emit: () => `{ ${getConstantStatement(name, value.emit())} ${tail.emit()} }`,
      getProduced: tail.getProduced,
    };
  }
  if (covered.origin.kind !== "None" && covered.origin.kind !== "Node") throw UNCOUNTED;
  const costs = covered.origin.kind === "Node" ? [covered.origin.node] : [];
  const atoms: Atoms = { scope: frame.scope, names: [], codes: [] };
  const set = bindPart(cover, atoms, source, covered);
  if (covered.compiled === undefined) rejectStreamedBound(program, source, frame.scope);
  const loop = compileBound(program, set, { ...frame, scope: atoms.scope });
  expectType({ type: loop.element, emit: () => "" }, type);
  const block = { ...openBlock(), costs };
  const exhausted = { ...openBlock(), costs };
  const tail = countProduced(
    compileItems(cover, { ...walk, block, primed, branches: [...walk.branches, walk.primed] }),
    site.node,
  );
  return trackProduced(cover, () => {
    return `{ ${getAtomStatements(atoms)} ${loop.header(name)} { ${enter(cover, block, tail.emit())} } ${enter(cover, exhausted, "")} }`;
  });
};

const compileCoveredAction = (cover: Cover, action: CoveredAction, scope: TierScope) => {
  const block = openBlock();
  const primed = cover.program.variableTypes.map(() => undefined);
  const tail = compileItem(
    cover,
    {
      kind: "Predicate",
      expression: action.expression,
      scope,
      node: action.node,
      inlining: [],
      loop: undefined,
      entries: [],
    },
    { relation: action.node, primed, block, branches: [], rest: [] },
  );
  return () => enter(cover, block, tail.emit());
};

const compileConstraint = (cover: Cover, check: CoveredCheck): Compiled => {
  const compiled = compileCoveredCheck(cover, check);
  const held = { ...openBlock(), costs: [check.node] };
  const failed = { ...openBlock(), counts: [check.node] };
  return {
    type: compiled.type,
    emit: () =>
      `(${compiled.emit()} ? (${getCounter(cover, held)}, true) : (${getCounter(cover, failed)}, false))`,
  };
};

const compileCoveredCheck = (cover: Cover, check: CoveredCheck): Compiled => {
  const block = openBlock();
  const frame: Frame = {
    scope: new Map(),
    primed: cover.program.variableTypes.map(() => undefined),
    variables: getVariableCodes(cover.program),
    isNext: false,
    isLevelKnown: true,
  };
  const compiled = compileCovered(cover, check.expression, frame, {
    node: check.node,
    block,
    branches: [],
    entries: [],
  });
  return countIn(cover, block, expectBool(compiled));
};

const getActionScope = (cover: Cover, scope: Scope | undefined): TierScope => {
  if (scope === undefined) return new Map();
  const known = cover.scopes.get(scope);
  if (known) return known;
  const outer = getActionScope(cover, scope.parent);
  const bound = withBinding(outer, scope.name, getActionBinding(cover, scope));
  cover.scopes.set(scope, bound);
  return bound;
};

const getActionBinding = (cover: Cover, scope: Scope): Binding => {
  const binding = scope.binding;
  if (binding.kind === "Operator") {
    const operator = binding.operator;
    if (operator.kind !== "Closure") throw UNCOUNTED;
    return {
      kind: "Operator",
      definition: createDefinition(scope.name, operator.body, operator.params),
      scope: getActionScope(cover, operator.scope),
    };
  }
  const value =
    binding.kind === "Value" ? binding.value : binding.isReleased ? binding.cache : undefined;
  if (value === undefined) throw UNCOUNTED;
  const constant: Binding = {
    kind: "Code",
    compiled: compileConstant(cover.program, value),
    source: undefined,
    constant: value,
  };
  cover.lazies.set(constant, { ...createUncounted(getValueOrigin(value)), depth: 0 });
  return constant;
};

// TLC charges a tuple, a record or a function that it converts to compare it with a value of another of these classes.
const isConverted = (constructed: Constructed) => {
  const type = resolveType(constructed.type);
  switch (constructed.expression.kind) {
    case "Tuple":
      return type.kind !== "Tup" && (type.kind !== "Seq" || type.isMixed === true);
    case "Record":
      return type.kind !== "Rec";
    case "FunctionConstruction":
      return (type.kind !== "Fn" && type.kind !== "Map") || type.isMixed === true;
    case "Apply":
      return (
        constructed.expression.operator === "@@" &&
        ((type.kind !== "Fn" && type.kind !== "Map") || type.isMixed === true)
      );
    default:
      return false;
  }
};

const canHoldSet = (type: Type, visited = new Set<Type>()): boolean => {
  const resolved = resolveType(type);
  if (["Set", "Mix", "Opt"].includes(resolved.kind)) return true;
  if (visited.has(resolved)) return false;
  visited.add(resolved);
  return getInnerTypes(resolved).some((inner) => canHoldSet(inner, visited));
};

export const createStepCounter = (
  coverage: Coverage,
  initialCounts: CoverageCounts,
  actions: CoveredAction[],
  invariants: CoveredCheck[],
  constraints: CoveredCheck[],
) => {
  let blocks: Block[] = [];
  let counters: Float64Array = new Float64Array(0);
  return {
    compile: (program: Program, isLive: boolean) => {
      const cover = createCover(program, coverage);
      const constructed: Constructed[] = [];
      program.constructed = constructed;
      blocks = cover.blocks;
      const scopes = actions.map((action) => getActionScope(cover, action.scope));
      return {
        next: actions.map((action, index) => compileCoveredAction(cover, action, scopes[index])),
        invariants: invariants.map((invariant) => compileCoveredCheck(cover, invariant)),
        constraints: constraints.map((constraint) => compileConstraint(cover, constraint)),
        getSize: () => {
          if (constructed.some(isConverted)) throw UNCOUNTED;
          // TLC's liveness check charges what it draws from a state's sets to the expressions that built them.
          if (isLive && program.variableTypes.some((type) => canHoldSet(type))) throw UNCOUNTED;
          return blocks.length;
        },
      };
    },
    start: (started: Float64Array) => {
      counters = started.fill(0);
      setCounts(coverage, initialCounts);
    },
    countNewState: (action: number) => {
      coverage.costs.secondary[actions[action].node]++;
    },
    countFingerprint: (variable: number, low: number, high: number) =>
      countFingerprint(coverage, variable, low, high),
    flush: () => {
      for (let index = 0; index < blocks.length; index++) {
        const count = counters[index];
        for (const node of blocks[index].counts) countCoverage(coverage, node, count);
        for (const node of blocks[index].costs) coverage.costs.secondary[node] += count;
        counters[index] = 0;
      }
    },
  };
};
