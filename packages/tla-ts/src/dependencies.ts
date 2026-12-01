import {
  getChildren,
  getDefinitionExpressions,
  getReferencedName,
  isLocallyResolved,
  type Bound,
  type Definition,
  type Expression,
} from "./ast";
import { TlaSharedBaseError } from "./errors";
import type { Environment } from "./evaluate";
import { hasSubstitutedName } from "./instances";
import { ACTION_LEVEL, CONSTANT_LEVEL, TEMPORAL_LEVEL, VARIABLE_LEVEL } from "./levels";
import { getBoundNames } from "./resolve";

interface DefinitionNames extends Pick<
  Environment,
  | "definitions"
  | "theorems"
  | "substitutions"
  | "constants"
  | "bodyValues"
  | "boundSubstitutions"
  | "variableIndex"
  | "builtins"
  | "variables"
  | "replacedDefinitions"
> {}

const isLetSubstitute = (definition: Definition) => "isLetSubstitute" in definition;

const getFactExpressions = (definition: Definition, environment: DefinitionNames) =>
  environment.bodyValues.has(definition.body) ? [] : getDefinitionExpressions(definition);

export interface DefinitionFacts {
  ids: Map<Definition, number>;
  rows: Uint32Array;
  words: number;
  // The effects of a LET definition in the definitions, which a check reads for each LET of an
  // action it compiles.
  getLetEffects: (definition: Definition) => number | undefined;
  isVaryingBody: (body: Expression) => boolean;
  isStreamedBody: (body: Expression) => boolean;
  // The facts of a group's base, where these facts are the base's.
  base: BaseFacts | undefined;
}

// What the walk for varying bodies finds: the bodies that vary, those that vary only where an
// effectful value exists, whether one does, and the bodies that stream.
interface VaryingParts {
  bodies: ReadonlySet<Expression>;
  parameterBodies: ReadonlySet<Expression>;
  hasEffectfulValue: boolean;
  streamedBodies: ReadonlySet<Expression>;
}

// The facts of a group's base: its definitions, which hold ids 0 to B - 1 in each file's facts, with
// their rows and effects as the base closed them, which no definition of a file changes, as none of
// the base's reads one. A row holds one word, as the base declares no variables.
export interface BaseFacts {
  definitions: readonly Definition[];
  ids: ReadonlyMap<Definition, number>;
  rows: Uint32Array;
  effects: Uint32Array;
  getLetEffects: (definition: Definition) => number | undefined;
  varying: VaryingParts;
  assumptions: ReadonlySet<Expression>;
}

interface EffectRows {
  ids: Map<Definition, number>;
  effects: Uint32Array;
  rows: Uint32Array;
  words: number;
}

const NONCONSTANT = 1;
const IMPURE = 2;
const REPEATED_EFFECT = 4;
const STREAMED = 8;
const READS_IMPURE = 16;
const VARIABLE_LEVEL_FLAGS = 32;
const ACTION_LEVEL_FLAGS = VARIABLE_LEVEL_FLAGS | 64;
const TEMPORAL_LEVEL_FLAGS = ACTION_LEVEL_FLAGS | 128;
const RANDOM = 256;
const ABOVE_CONSTANT_BOUND = 512;
const TLC_EVAL = 1024;
const REEVALUATION_SHOWN = 2048;

const PARAMETER_REACH = 1;
const EFFECT_REACH = 2;
const OPERATOR_NAME = 4;
const STREAM_REACH = 8;

const ACTION_KINDS = new Set<Expression["kind"]>([
  "Prime",
  "Unchanged",
  "BoxAction",
  "AngleAction",
]);

const TEMPORAL_KINDS = new Set<Expression["kind"]>([
  "Always",
  "Eventually",
  "WeakFairness",
  "StrongFairness",
]);

const NONCONSTANT_KINDS = new Set<Expression["kind"]>([
  ...ACTION_KINDS,
  ...TEMPORAL_KINDS,
  "Enabled",
  "EnabledVariable",
]);

const TEMPORAL_OPERATORS = new Set(["~>", "-+->"]);

const NONCONSTANT_OPERATORS = new Set([...TEMPORAL_OPERATORS, "\\cdot"]);

const IMPURE_BUILTINS = new Set([
  "Print",
  "PrintT",
  "Assert",
  "JavaTime",
  "RandomElement",
  "TLCGet",
  "TLCSet",
  "JsonSerialize",
  "ndJsonSerialize",
  "JsonDeserialize",
  "ndJsonDeserialize",
  "Serialize",
]);

const STREAMED_BUILTINS = new Set(["UNION", "\\cup"]);

const RANDOM_BUILTINS = new Set(["RandomSubset", "RandomSetOfSubsets", "RandomSubsetSet"]);

interface Edge {
  // The name that the reference reads, which a substitution may give another definition.
  name: string;
  callee: Definition;
  isOverridden: boolean;
  isLevelCounted: boolean;
  isBoundCounted: boolean;
  // Spec#lookup gives a substituted constant or definition its substitute's OpDefNode, whose body
  // Tool#evalAppl evaluates at each reference.
  isSubstitute: boolean;
  // The innermost LET definition around the reference, or -1.
  owner: number;
}

// A reference to a definition that a builtin replaces, which a check's substitution may give
// another definition.
interface ReplacedReference {
  name: string;
  flags: number;
  owner: number;
}

// The LET definitions that the walk of the definitions meets, numbered as it meets them: each
// one's innermost enclosing LET definition and the effects of the builtins in its expressions.
interface LetColumns {
  numbers: Map<Definition, number>;
  parents: number[];
  effects: number[];
}

interface Substitute {
  body: Expression;
  substitutes: ReadonlyMap<string, Substitute> | undefined;
}

const collectLocalFacts = (
  expressions: Expression[],
  environment: DefinitionNames,
  words: number,
  lets?: LetColumns,
) => {
  const row = new Uint32Array(words);
  const edges: Edge[] = [];
  const replacedReferences: ReplacedReference[] = [];
  let owner = -1;
  const addEffects = (effects: number) => {
    row[0] |= effects;
    if (owner !== -1 && lets) lets.effects[owner] |= effects;
  };
  const getOwnLevelFlags = (node: Expression) => {
    const kind = node.kind;
    if (ACTION_KINDS.has(kind) || (kind === "Apply" && node.operator === "\\cdot")) {
      return ACTION_LEVEL_FLAGS;
    }
    if (kind === "Enabled" || kind === "EnabledVariable") return VARIABLE_LEVEL_FLAGS;
    if (
      TEMPORAL_KINDS.has(kind) ||
      (kind === "UnboundedQuantifier" && node.isTemporal === true) ||
      (kind === "Apply" && TEMPORAL_OPERATORS.has(node.operator))
    ) {
      return TEMPORAL_LEVEL_FLAGS;
    }
    return undefined;
  };
  const contexts = new Map<Expression, number>();
  const visit = (
    node: Expression,
    isLevelCounted: boolean,
    isOperatorArgument: boolean,
    substitutes: ReadonlyMap<string, Substitute> | undefined,
  ) => {
    const kind = node.kind;
    if (kind === "Selection") {
      const seen = contexts.get(node.expression) ?? 0;
      const context = isLevelCounted ? (isOperatorArgument ? 1 : 2) : isOperatorArgument ? 4 : 8;
      if ((seen & context) !== 0) return;
      contexts.set(node.expression, seen | context);
    }
    // TLC's getLevelBound takes an operator argument for a constant.
    const nonconstantFlags = isOperatorArgument ? NONCONSTANT : NONCONSTANT | ABOVE_CONSTANT_BOUND;
    if (
      NONCONSTANT_KINDS.has(kind) ||
      (kind === "UnboundedQuantifier" && node.isTemporal === true) ||
      (kind === "Apply" && NONCONSTANT_OPERATORS.has(node.operator))
    ) {
      row[0] |= nonconstantFlags;
    }
    if (NONCONSTANT_KINDS.has(kind)) row[0] |= READS_IMPURE;
    const ownLevelFlags = getOwnLevelFlags(node);
    if (isLevelCounted && ownLevelFlags !== undefined) row[0] |= ownLevelFlags;
    const isInnerLevelCounted = isLevelCounted && ownLevelFlags === undefined;
    const name = getReferencedName(node);
    const isLocal = name !== undefined && isLocallyResolved(node);
    // SymbolNodeValueLookupProvider#getLevelBoundAppl returns 1 for a name a root variable shares (opName.getVarLoc() >= 0), such as a parameter's or a substituted declaration's.
    if (
      (isLocal && environment.variableIndex.has(name)) ||
      hasSubstitutedName(node, environment.variableIndex)
    ) {
      if (!isOperatorArgument) row[0] |= ABOVE_CONSTANT_BOUND;
      if (isInnerLevelCounted) row[0] |= VARIABLE_LEVEL_FLAGS;
    }
    if (name !== undefined && !isLocal) {
      const target = environment.substitutions.get(name) ?? name;
      const definition = environment.definitions.get(target);
      const isOverridden = environment.constants.has(name);
      const variableIndex = environment.variableIndex.get(name);
      const builtin = environment.builtins.get(target);
      if (
        variableIndex !== undefined ||
        builtin?.isStateLevel ||
        (definition && environment.variableIndex.has(definition.name))
      ) {
        // TLC's getLevelBound takes an operator argument for a constant.
        row[0] |=
          kind === "Identifier" && builtin && builtin.arity > 0 ? NONCONSTANT : nonconstantFlags;
      }
      if (variableIndex !== undefined) {
        if (isInnerLevelCounted) row[0] |= VARIABLE_LEVEL_FLAGS;
        if (!isOverridden) row[1 + (variableIndex >>> 5)] |= 1 << (variableIndex & 31);
      }
      if (definition) {
        edges.push({
          name,
          callee: definition,
          isOverridden,
          isLevelCounted: isInnerLevelCounted,
          // TLC's getLevelBound reads neither an operator argument's body nor a theorem's.
          isBoundCounted: !(
            isOperatorArgument ||
            kind === "OperatorReference" ||
            (kind === "Identifier" &&
              definition.kind === "Operator" &&
              definition.params.length > 0) ||
            environment.theorems.has(target)
          ),
          isSubstitute: target !== name,
          owner,
        });
      } else {
        const replaced = environment.replacedDefinitions.get(target);
        if (replaced) {
          replacedReferences.push({
            name,
            flags:
              (isInnerLevelCounted ? LEVEL_EDGE : 0) |
              (isOperatorArgument ||
              kind === "OperatorReference" ||
              (kind === "Identifier" && replaced.kind === "Operator" && replaced.params.length > 0)
                ? 0
                : BOUND_EDGE),
            owner,
          });
        }
        const builtinName = builtin?.name ?? target;
        const isImpure = IMPURE_BUILTINS.has(builtinName) || builtin?.isStateLevel === true;
        // Reading the level of the state being checked shows nothing and reads the same again.
        const isLevelRead =
          builtinName === "TLCGet" &&
          node.kind === "Apply" &&
          node.args.length === 1 &&
          node.args[0].kind === "String" &&
          node.args[0].value === "level";
        if (isImpure) {
          addEffects(IMPURE | (builtinName === "Assert" || isLevelRead ? 0 : REPEATED_EFFECT));
        }
        if (STREAMED_BUILTINS.has(builtinName)) addEffects(STREAMED);
        const isRandom = builtin !== undefined && RANDOM_BUILTINS.has(builtin.name);
        if (isRandom) addEffects(RANDOM);
        if (builtinName === "TLCEval") addEffects(TLC_EVAL);
        if (!isOverridden && (isImpure || isRandom)) row[0] |= READS_IMPURE;
        if (
          isInnerLevelCounted &&
          !isOverridden &&
          variableIndex === undefined &&
          builtin?.isStateLevel &&
          !builtin.isLevelConstant
        ) {
          row[0] |= builtin.isActionLevel ? ACTION_LEVEL_FLAGS : VARIABLE_LEVEL_FLAGS;
        }
      }
    }
    const substitute = isLocal ? substitutes?.get(name) : undefined;
    if (substitute) {
      visit(substitute.body, isInnerLevelCounted, isOperatorArgument, substitute.substitutes);
    }
    // TLC's SubstInNode binds an instance's substitute lazily, so its level counts only where the instanced definition reads it.
    if (
      kind === "Let" &&
      (environment.boundSubstitutions.lets.has(node) ||
        node.definitions.some(
          (definition) => isLetSubstitute(definition) || "standardDefinition" in definition,
        ))
    ) {
      const isBound = environment.boundSubstitutions.lets.has(node);
      const innerSubstitutes = new Map(substitutes);
      node.definitions.forEach((definition) => {
        if (isBound || isLetSubstitute(definition)) {
          innerSubstitutes.set(definition.name, { body: definition.body, substitutes });
        }
      });
      node.definitions.forEach((definition) => {
        if (isBound || isLetSubstitute(definition)) return;
        // TLC's getLevelBound reads a standard operator's TLA+ definition, not the builtin a LET instance's alias forwards to.
        if ("standardDefinition" in definition) {
          visit(definition.body, isInnerLevelCounted, true, innerSubstitutes);
          getDefinitionExpressions(definition.standardDefinition).forEach((expression) =>
            visit(expression, false, isOperatorArgument, undefined),
          );
          return;
        }
        getDefinitionExpressions(definition).forEach((child) =>
          visit(child, isInnerLevelCounted, isOperatorArgument, innerSubstitutes),
        );
      });
      visit(node.body, isInnerLevelCounted, isOperatorArgument, innerSubstitutes);
      return;
    }
    if (node.kind !== "Let" || !lets) {
      const children = getChildren(node);
      const isChildArgument = isOperatorArgument || kind === "Lambda";
      for (let index = 0; index < children.length; index++) {
        visit(children[index], isInnerLevelCounted, isChildArgument, substitutes);
      }
      return;
    }
    const outer = owner;
    node.definitions.forEach((definition) => {
      owner = lets.parents.push(outer) - 1;
      lets.effects.push(0);
      lets.numbers.set(definition, owner);
      getDefinitionExpressions(definition).forEach((child) =>
        visit(child, isInnerLevelCounted, isOperatorArgument, substitutes),
      );
      owner = outer;
    });
    visit(node.body, isInnerLevelCounted, isOperatorArgument, substitutes);
  };
  expressions.forEach((expression) => visit(expression, true, false, undefined));
  return { row, edges, replacedReferences };
};

const WIDE_CHARACTER = /[\u0100-\uffff]/;

const DESERIALIZERS = new Set(["JsonDeserialize", "ndJsonDeserialize"]);

export const isWideString = (text: string) => WIDE_CHARACTER.test(text);

export const isDeserializer = (name: string) => DESERIALIZERS.has(name);

const isWideExpression = (expression: Expression, checked: Set<Expression>): boolean => {
  if (expression.kind === "Selection") {
    if (checked.has(expression.expression)) return false;
    checked.add(expression.expression);
  }
  return (
    (expression.kind === "String" && isWideString(expression.value)) ||
    (expression.kind === "Apply" && isDeserializer(expression.operator)) ||
    getChildren(expression).some((child) => isWideExpression(child, checked))
  );
};

// Whether a definition holds a string with a character above U+00FF or reads a deserializer, for
// which TLC fingerprints strings by the low byte of each character.
export const isWideDefinition = (definition: Definition, checked: Set<Expression>) =>
  isWideExpression(definition.body, checked) ||
  (definition.kind === "Function" &&
    definition.bounds.some((bound) => isWideExpression(bound.set, checked)));

const OVERRIDDEN_EDGE = 1;
const LEVEL_EDGE = 2;
const BOUND_EDGE = 4;
const SUBSTITUTE_EDGE = 8;

const getEdgeFlags = (edge: Edge) =>
  (edge.isLevelCounted ? LEVEL_EDGE : 0) | (edge.isBoundCounted ? BOUND_EDGE : 0);

// What a definition of a prepared module shows of itself: its own row of facts, the names it reads
// in place of the definitions they resolve to, and its LET definitions, numbered from 0, so that a
// check that links the definition reads them rather than walk the definition again. They hold for
// a check whose variables, constants, and builtins are those of the check they were collected in.
export interface PreparedFacts {
  row: Uint32Array;
  names: string[];
  // The LEVEL_EDGE and BOUND_EDGE bits of each reference.
  edgeFlags: Uint8Array;
  owners: Int32Array;
  letParents: Int32Array;
  letEffects: Uint32Array;
  isWide: boolean;
}

export const getPreparedFacts = (
  definition: Definition,
  environment: DefinitionNames,
  words: number,
): PreparedFacts => {
  const lets: LetColumns = { numbers: new Map(), parents: [], effects: [] };
  const local = collectLocalFacts(
    getFactExpressions(definition, environment),
    environment,
    words,
    lets,
  );
  const replaced = local.replacedReferences;
  return {
    row: local.row,
    names: [
      ...local.edges.map((edge) => edge.name),
      ...replaced.map((reference) => reference.name),
    ],
    edgeFlags: Uint8Array.from([
      ...local.edges.map(getEdgeFlags),
      ...replaced.map((reference) => reference.flags),
    ]),
    owners: Int32Array.from([
      ...local.edges.map((edge) => edge.owner),
      ...replaced.map((reference) => reference.owner),
    ]),
    letParents: Int32Array.from(lets.parents),
    letEffects: Uint32Array.from(lets.effects),
    isWide: isWideDefinition(definition, new Set()),
  };
};

// The local row of a prepared definition in a check, whose edges go to addEdge with the
// definitions that its names resolve to there, and whose LET definitions are numbered after those
// already in lets, in the order the walk of its expressions meets them.
const readPreparedFacts = (
  prepared: PreparedFacts,
  environment: DefinitionNames,
  lets: LetColumns,
  addEdge: (callee: Definition, flags: number, owner: number) => void,
) => {
  const base = lets.parents.length;
  prepared.letParents.forEach((parent, index) => {
    lets.parents.push(parent === -1 ? -1 : base + parent);
    lets.effects.push(prepared.letEffects[index]);
  });
  prepared.names.forEach((name, index) => {
    const callee = environment.definitions.get(environment.substitutions.get(name) ?? name);
    if (callee === undefined) return;
    const owner = prepared.owners[index];
    addEdge(
      callee,
      prepared.edgeFlags[index] |
        (environment.constants.has(name) ? OVERRIDDEN_EDGE : 0) |
        (environment.substitutions.has(name) ? SUBSTITUTE_EDGE : 0),
      owner === -1 ? -1 : base + owner,
    );
  });
  return prepared.row;
};

// The edges of each node, those of node n from targets[starts[n]] up to targets[starts[n + 1]].
interface EdgeLists {
  starts: Int32Array;
  targets: Int32Array;
}

// The rows closed over the edges, where the rows of the nodes below offset are closed already and
// those nodes call no other.
const closeRows = (
  local: Uint32Array,
  words: number,
  edges: EdgeLists,
  mask: number,
  offset = 0,
) => {
  const count = edges.starts.length - 1;
  const starts = edges.starts;
  const targets = edges.targets;
  const closed = local.slice();
  const index = new Int32Array(count).fill(-1, offset);
  const lowLink = new Int32Array(count);
  const component = new Int32Array(count).fill(-2, 0, offset).fill(-1, offset);
  const stack: number[] = [];
  const frames: number[] = [];
  let nextIndex = 0;
  let componentCount = 0;
  const orRow = (into: number, from: number) => {
    for (let word = 0; word < words; word++) {
      const bits = closed[from * words + word];
      closed[into * words + word] |= word === 0 ? bits & mask : bits;
    }
  };
  const enter = (node: number) => {
    frames.push(node, 0);
    index[node] = lowLink[node] = nextIndex++;
    stack.push(node);
  };
  for (let root = offset; root < count; root++) {
    if (index[root] !== -1) continue;
    enter(root);
    while (frames.length > 0) {
      const node = frames[frames.length - 2];
      const position = frames[frames.length - 1];
      if (starts[node] + position < starts[node + 1]) {
        frames[frames.length - 1] = position + 1;
        const callee = targets[starts[node] + position];
        if (index[callee] === -1) {
          enter(callee);
        } else if (component[callee] === -1) {
          lowLink[node] = Math.min(lowLink[node], index[callee]);
        }
        continue;
      }
      frames.length -= 2;
      if (frames.length > 0) {
        const caller = frames[frames.length - 2];
        lowLink[caller] = Math.min(lowLink[caller], lowLink[node]);
      }
      if (lowLink[node] !== index[node]) continue;
      let bottom = stack.length - 1;
      while (stack[bottom] !== node) bottom--;
      const top = stack.length - 1;
      const first = stack[top];
      for (let position = top; position >= bottom; position--) {
        component[stack[position]] = componentCount;
      }
      componentCount++;
      for (let position = top; position >= bottom; position--) {
        const member = stack[position];
        if (member !== first) orRow(first, member);
        for (let edge = starts[member]; edge < starts[member + 1]; edge++) {
          if (component[targets[edge]] !== component[first]) orRow(first, targets[edge]);
        }
      }
      for (let position = top - 1; position >= bottom; position--) orRow(stack[position], first);
      stack.length = bottom;
    }
  }
  return closed;
};

const PURITY_MASK = IMPURE | REPEATED_EFFECT | STREAMED | RANDOM | TLC_EVAL;
// FcnLambdaValue#apply evaluates the body again at each application, as an uncached LazyValue
// evaluates its expression again at each reference. Only what a second evaluation shows tells that
// apart from keeping the first result: output, TLCSet's registers, TLCGet and JavaTime read again,
// or other random draws. An Assert that holds holds again, and one that fails throws its
// EvalException the first time, as any error does.
const EFFECT_MASK = REPEATED_EFFECT | RANDOM;
// TLC streams a fresh \cup or UNION as it streams the startup value.
const SHOWN_MASK = IMPURE | REPEATED_EFFECT | RANDOM | TLC_EVAL;

// The local row of a definition, whose edges go to addEdge.
const collectEdges = (
  definition: Definition,
  environment: DefinitionNames,
  words: number,
  lets: LetColumns,
  addEdge: (callee: Definition, flags: number, owner: number) => void,
) => {
  const facts = collectLocalFacts(
    getFactExpressions(definition, environment),
    environment,
    words,
    lets,
  );
  facts.edges.forEach((edge) =>
    addEdge(
      edge.callee,
      getEdgeFlags(edge) |
        (edge.isOverridden ? OVERRIDDEN_EDGE : 0) |
        (edge.isSubstitute ? SUBSTITUTE_EDGE : 0),
      edge.owner,
    ),
  );
  return facts.row;
};
const READ_MASK = NONCONSTANT | READS_IMPURE;
const STARTUP_MASK = NONCONSTANT | ABOVE_CONSTANT_BOUND;

const isEvaluatedOnce = (definition: Definition, flags: number) =>
  definition.kind === "Operator" && definition.params.length === 0 && (flags & STARTUP_MASK) === 0;

// The definition of a prepared module whose body holds each LET definition, which a graph notes as
// it decodes the body, so that the facts of a check number its LET definitions only where it asks
// for one, and a graph holds the LET definitions only in their bodies.
const letOwners = new WeakMap<Definition, Definition>();

export const noteLetOwners = (definition: Definition) => {
  const visit = (node: Expression): void => {
    if (node.kind === "Let") {
      node.definitions.forEach((inner) => {
        letOwners.set(inner, definition);
        getDefinitionExpressions(inner).forEach(visit);
      });
    }
    getChildren(node).forEach(visit);
  };
  getDefinitionExpressions(definition).forEach(visit);
};

// A definition's LET definitions at the numbers from 0 that the walk of its expressions gives them,
// as the walk of a build numbered them.
const collectLetDefinitions = (
  definition: Definition,
  environment: DefinitionNames,
  words: number,
) => {
  const lets: LetColumns = { numbers: new Map(), parents: [], effects: [] };
  collectLocalFacts(getFactExpressions(definition, environment), environment, words, lets);
  const numbered: (Definition | undefined)[] = Array.from({ length: lets.parents.length });
  lets.numbers.forEach((number, inner) => {
    numbered[number] = inner;
  });
  return numbered;
};

// The base's closed row of each pass, as the base's rows and effects keep it: the bits of the pass's
// mask, and, for the pass of what a substitute shows again, a bit of it where the row shows it.
const getBaseRows = (base: BaseFacts, words: number, count: number) => {
  const length = base.definitions.length;
  const getRows = (getWord: (id: number) => number) => {
    const rows = new Uint32Array(count * words);
    for (let id = 0; id < length; id++) rows[id * words] = getWord(id);
    return rows;
  };
  return {
    reads: getRows((id) => base.rows[id] & READ_MASK),
    levels: getRows((id) => base.rows[id] & TEMPORAL_LEVEL_FLAGS),
    startup: getRows((id) => base.rows[id] & ABOVE_CONSTANT_BOUND),
    shown: getRows((id) => ((base.rows[id] & REEVALUATION_SHOWN) === 0 ? 0 : IMPURE)),
    purity: getRows((id) => base.rows[id] & PURITY_MASK),
    effects: getRows((id) => base.effects[id]),
  };
};

const EMPTY_BASE: BaseFacts = {
  definitions: [],
  ids: new Map(),
  rows: new Uint32Array(0),
  effects: new Uint32Array(0),
  getLetEffects: () => undefined,
  varying: {
    bodies: new Set(),
    parameterBodies: new Set(),
    hasEffectfulValue: false,
    streamedBodies: new Set(),
  },
  assumptions: new Set(),
};

// The facts of the definitions. Those of a group's base come first, with the ids and rows the base
// gave them, and only the others are walked and closed. A check that starts a base names its
// definitions, whose facts it keeps.
export const createDefinitionFacts = (
  environment: DefinitionNames,
  assumptions: Expression[],
  prepared: ReadonlyMap<Definition, PreparedFacts> = new Map(),
  base: BaseFacts = EMPTY_BASE,
  baseDefinitions?: readonly Definition[],
): DefinitionFacts => {
  const definitions = [...new Set(environment.definitions.values())];
  const offset = base.definitions.length;
  const words = 1 + ((environment.variables.length + 31) >>> 5);
  const isPrefix = (prefix: readonly Definition[]) =>
    prefix.every((definition, id) => definitions[id] === definition);
  if (!isPrefix(base.definitions) || (offset > 0 && base.rows.length !== offset)) {
    throw new TlaSharedBaseError(
      "base-definitions",
      "a file's link changes its base's definitions",
    );
  }
  if (baseDefinitions !== undefined && (!isPrefix(baseDefinitions) || words !== 1)) {
    throw new TlaSharedBaseError(
      "base-definitions",
      "the modules they share declare variables, or their config changes their definitions",
    );
  }
  const ids = new Map(base.ids);
  definitions.forEach((definition, id) => {
    if (id >= offset) ids.set(definition, id);
  });
  const baseRows = getBaseRows(base, words, definitions.length);
  const local = baseRows.reads;
  const localImpurity = baseRows.purity;
  const lets: LetColumns = { numbers: new Map(), parents: [], effects: [] };
  // Where the LET numbers of each prepared definition start, or -1 for a definition this walk
  // numbers itself.
  const letStarts = new Int32Array(definitions.length).fill(-1);
  // Each reference from a definition, from edgeStarts[id] on: the callee's id, whether a constant
  // overrides it, it counts toward the level and toward the level bound, and the LET definition
  // around it.
  const edgeStarts = new Int32Array(definitions.length + 1);
  const callees: number[] = [];
  const edgeFlags: number[] = [];
  const owners: number[] = [];
  const addEdge = (callee: Definition, flags: number, owner: number) => {
    callees.push(ids.get(callee) ?? -1);
    edgeFlags.push(flags);
    owners.push(owner);
  };
  definitions.forEach((definition, id) => {
    edgeStarts[id] = callees.length;
    if (id < offset) return;
    const preparedFacts = prepared.get(definition);
    const isPrepared = preparedFacts !== undefined && preparedFacts.row.length === words;
    if (isPrepared) letStarts[id] = lets.parents.length;
    const row = isPrepared
      ? readPreparedFacts(preparedFacts, environment, lets, addEdge)
      : collectEdges(definition, environment, words, lets, addEdge);
    local.set(row, id * words);
    localImpurity[id * words] = row[0] & PURITY_MASK;
  });
  edgeStarts[definitions.length] = callees.length;
  // The edges for which isIncluded holds, as lists for each definition.
  const getEdgeLists = (isIncluded: (edge: number) => boolean): EdgeLists => {
    const starts = new Int32Array(definitions.length + 1);
    const targets: number[] = [];
    for (let id = 0; id < definitions.length; id++) {
      starts[id] = targets.length;
      for (let edge = edgeStarts[id]; edge < edgeStarts[id + 1]; edge++) {
        if (isIncluded(edge)) targets.push(callees[edge]);
      }
    }
    starts[definitions.length] = targets.length;
    return { starts, targets: Int32Array.from(targets) };
  };
  // Each pass closes the rows of the definitions after the base's, from the base's closed rows.
  const getPassRows = (passRows: Uint32Array, from: Uint32Array) => {
    passRows.set(from.subarray(offset * words), offset * words);
    return passRows;
  };
  const readEdges = getEdgeLists((edge) => (edgeFlags[edge] & OVERRIDDEN_EDGE) === 0);
  const reads = closeRows(local, words, readEdges, READ_MASK, offset);
  const levels = closeRows(
    getPassRows(baseRows.levels, local),
    words,
    getEdgeLists((edge) => (edgeFlags[edge] & (OVERRIDDEN_EDGE | LEVEL_EDGE)) === LEVEL_EDGE),
    TEMPORAL_LEVEL_FLAGS,
    offset,
  );
  const startup = closeRows(
    getPassRows(baseRows.startup, local),
    words,
    getEdgeLists((edge) => (edgeFlags[edge] & (OVERRIDDEN_EDGE | BOUND_EDGE)) === BOUND_EDGE),
    ABOVE_CONSTANT_BOUND,
    offset,
  );
  // SpecProcessor#processConstantDefns evaluates a substitute before it stores the definitions the
  // substitute reads, so their draws and output can show again.
  const shown = getPassRows(baseRows.shown, localImpurity);
  const closedShown =
    environment.substitutions.size > 0
      ? closeRows(shown, words, readEdges, SHOWN_MASK, offset)
      : shown;
  const purity = closeRows(
    localImpurity,
    words,
    getEdgeLists(
      (edge) =>
        !isEvaluatedOnce(
          definitions[callees[edge]],
          reads[callees[edge] * words] | startup[callees[edge] * words],
        ) ||
        ((edgeFlags[edge] & SUBSTITUTE_EDGE) !== 0 &&
          (closedShown[callees[edge] * words] & SHOWN_MASK) !== 0),
    ),
    PURITY_MASK,
    offset,
  );
  const rows = reads.map((word, position) =>
    position < offset * words
      ? position % words === 0
        ? base.rows[position / words]
        : 0
      : position % words === 0
        ? (word & READ_MASK) |
          (startup[position] & ABOVE_CONSTANT_BOUND) |
          (levels[position] & TEMPORAL_LEVEL_FLAGS) |
          (purity[position] & PURITY_MASK) |
          ((closedShown[position] & SHOWN_MASK) === 0 ? 0 : REEVALUATION_SHOWN)
        : word,
  );
  // A LET definition's effects are those of its builtins and of the definitions it calls, and with
  // them those of the LET definitions in it, which come after it in the numbering.
  for (let edge = 0; edge < callees.length; edge++) {
    if (owners[edge] === -1) continue;
    const callee = rows[callees[edge] * words];
    if (
      !isEvaluatedOnce(definitions[callees[edge]], callee) ||
      ((edgeFlags[edge] & SUBSTITUTE_EDGE) !== 0 && (callee & REEVALUATION_SHOWN) !== 0)
    ) {
      lets.effects[owners[edge]] |= callee & PURITY_MASK;
    }
  }
  for (let number = lets.parents.length - 1; number >= 0; number--) {
    const parent = lets.parents[number];
    if (parent !== -1) lets.effects[parent] |= lets.effects[number];
  }
  // The LET definitions of each prepared definition at the numbers its walk gives them, which a
  // check walks again where it first asks for one of them, once the definition's body is decoded.
  const preparedLets: ((Definition | undefined)[] | undefined)[] = [];
  const getPreparedLetNumber = (definition: Definition) => {
    const owner = letOwners.get(definition);
    const id = owner === undefined ? undefined : ids.get(owner);
    if (owner === undefined || id === undefined || letStarts[id] === -1) return undefined;
    const position = (preparedLets[id] ??= collectLetDefinitions(
      owner,
      environment,
      words,
    )).indexOf(definition);
    return position === -1 ? undefined : letStarts[id] + position;
  };
  const getLetEffects = (definition: Definition) => {
    const number = lets.numbers.get(definition) ?? getPreparedLetNumber(definition);
    return number === undefined ? base.getLetEffects(definition) : lets.effects[number];
  };
  const effects = closeRows(
    getPassRows(baseRows.effects, localImpurity),
    words,
    readEdges,
    EFFECT_MASK,
    offset,
  );
  const ownAssumptions = assumptions.filter((assumption) => !base.assumptions.has(assumption));
  const varying = collectReachedBodies(
    definitions,
    ownAssumptions,
    environment,
    { ids, effects, rows, words },
    offset,
    baseDefinitions !== undefined,
  );
  const hasEffectfulValue = base.varying.hasEffectfulValue || varying.hasEffectfulValue;
  return {
    ids,
    rows,
    words,
    getLetEffects,
    isVaryingBody: (body) =>
      base.varying.bodies.has(body) ||
      varying.bodies.has(body) ||
      (hasEffectfulValue &&
        (base.varying.parameterBodies.has(body) || varying.parameterBodies.has(body))),
    isStreamedBody: (body) =>
      base.varying.streamedBodies.has(body) || varying.streamedBodies.has(body),
    base:
      baseDefinitions &&
      (() => {
        const count = baseDefinitions.length;
        return {
          definitions: baseDefinitions,
          ids: new Map(baseDefinitions.map((definition, id) => [definition, id])),
          rows: rows.slice(0, count),
          effects: effects.slice(0, count),
          getLetEffects,
          varying,
          assumptions: new Set(assumptions),
        };
      })(),
  };
};

const getRow = (definition: Definition, environment: Environment): Uint32Array => {
  const facts = environment.facts;
  const id = facts.ids.get(definition);
  return id === undefined
    ? getExpressionsRow(getFactExpressions(definition, environment), environment)
    : facts.rows.subarray(id * facts.words, (id + 1) * facts.words);
};

const getExpressionsRow = (expressions: Expression[], environment: Environment) => {
  const words = environment.facts.words;
  const local = collectLocalFacts(expressions, environment, words);
  const row = local.row;
  local.edges.forEach((edge) => {
    const callee = getRow(edge.callee, environment);
    if (!edge.isOverridden) {
      row[0] |= callee[0] & READ_MASK;
      if (edge.isBoundCounted) row[0] |= callee[0] & ABOVE_CONSTANT_BOUND;
      if (edge.isLevelCounted) row[0] |= callee[0] & TEMPORAL_LEVEL_FLAGS;
      for (let word = 1; word < words; word++) row[word] |= callee[word];
    }
    if (isPurityInherited(edge, callee[0])) row[0] |= callee[0] & PURITY_MASK;
  });
  return row;
};

const isPurityInherited = (edge: Edge, flags: number) =>
  !isEvaluatedOnce(edge.callee, flags) || (edge.isSubstitute && (flags & REEVALUATION_SHOWN) !== 0);

const getOuterReach = (
  expressions: Expression[],
  scope: ReadonlyMap<string, number>,
  mask = PARAMETER_REACH | EFFECT_REACH,
) => {
  let reach = 0;
  const visit = (node: Expression) => {
    const name = getReferencedName(node);
    if (name !== undefined && (isLocallyResolved(node) || node.kind === "OperatorReference")) {
      reach |= scope.get(name) ?? 0;
    }
    getChildren(node).forEach(visit);
  };
  if (scope.size > 0) expressions.forEach(visit);
  return reach & mask;
};

const bindNames = (scope: ReadonlyMap<string, number>, names: string[], reach: number) =>
  reach === 0
    ? scope
    : new Map([...scope, ...names.map((name): [string, number] => [name, reach])]);

const isParameterized = (definition: Definition) =>
  definition.kind !== "Function" && definition.params.length > 0;

const isOperatorName = (
  node: Expression,
  scope: ReadonlyMap<string, number>,
  environment: DefinitionNames,
) => {
  const name = getReferencedName(node);
  if (name === undefined || node.kind === "Apply") return false;
  if (isLocallyResolved(node) || scope.has(name)) {
    return ((scope.get(name) ?? 0) & OPERATOR_NAME) !== 0;
  }
  const target = environment.substitutions.get(name) ?? name;
  const definition = environment.definitions.get(target);
  return definition === undefined
    ? (environment.builtins.get(target)?.arity ?? 0) > 0
    : isParameterized(definition);
};

// The bodies that vary or stream among the definitions from offset on and the assumptions, and,
// where isComplete holds or an effectful value exists, those that vary only where one does.
const collectReachedBodies = (
  definitions: Definition[],
  assumptions: Expression[],
  environment: DefinitionNames,
  effectRows: EffectRows,
  offset: number,
  isComplete: boolean,
): VaryingParts => {
  const varyingBodies = new Set<Expression>();
  const streamedBodies = new Set<Expression>();
  const parameterBodies: Expression[] = [];
  let hasEffectfulValue = false;
  const words = effectRows.words;
  const isEffectfulDefinition = (id: number) =>
    (effectRows.effects[id * words] & EFFECT_MASK) !== 0;
  const hasEffect = (expressions: Expression[]) => {
    const facts = collectLocalFacts(expressions, environment, words);
    return (
      (facts.row[0] & EFFECT_MASK) !== 0 ||
      facts.edges.some(
        (edge) =>
          !edge.isOverridden && isEffectfulDefinition(effectRows.ids.get(edge.callee) ?? -1),
      )
    );
  };
  const hasStream = (expressions: Expression[]) => {
    const facts = collectLocalFacts(expressions, environment, words);
    return (
      (facts.row[0] & STREAMED) !== 0 ||
      facts.edges.some((edge) => {
        const flags = effectRows.rows[(effectRows.ids.get(edge.callee) ?? -1) * words];
        return isPurityInherited(edge, flags) && (flags & STREAMED) !== 0;
      })
    );
  };
  const getReach = (
    expressions: Expression[],
    scope: ReadonlyMap<string, number>,
    isEffectful: boolean,
  ) =>
    (isEffectful && hasEffect(expressions) ? EFFECT_REACH : 0) | getOuterReach(expressions, scope);
  const getDefinitionReach = (
    expressions: Expression[],
    scope: ReadonlyMap<string, number>,
    isEffectful: boolean,
  ) =>
    (isEffectful && hasEffect(expressions) ? EFFECT_REACH : 0) |
    (hasStream(expressions) ? STREAM_REACH : 0) |
    getOuterReach(expressions, scope, PARAMETER_REACH | EFFECT_REACH | STREAM_REACH);
  const addValue = (
    expressions: Expression[],
    scope: ReadonlyMap<string, number>,
    isEffectful: boolean,
  ) => {
    hasEffectfulValue ||= isEffectful && (getReach(expressions, scope, true) & EFFECT_REACH) !== 0;
  };
  const addBody = (
    expressions: Expression[],
    body: Expression,
    scope: ReadonlyMap<string, number>,
    isEffectful: boolean,
  ) => {
    const reach = getOuterReach(expressions, scope);
    if ((reach & EFFECT_REACH) !== 0) varyingBodies.add(body);
    else if (reach !== 0) parameterBodies.push(body);
    addValue(expressions, scope, isEffectful);
  };
  const visitBounds = (
    bounds: Bound[],
    body: Expression,
    reach: number,
    scope: ReadonlyMap<string, number>,
    isEffectful: boolean,
  ) => {
    const sets = bounds.map((bound) => bound.set);
    sets.forEach((set) => visit(set, scope, isEffectful));
    const boundReach = reach | getReach(sets, scope, isEffectful);
    visit(body, bindNames(scope, getBoundNames(bounds), boundReach), isEffectful);
  };
  const visitDefinition = (
    definition: Definition,
    scope: ReadonlyMap<string, number>,
    isEffectful: boolean,
  ) => {
    if (definition.kind !== "Function") {
      const params = definition.params.map((param) => param.name);
      visit(definition.body, bindNames(scope, params, PARAMETER_REACH), isEffectful);
      return;
    }
    const bodyScope = new Map(scope).set(definition.name, 0);
    addBody([definition.body], definition.body, bodyScope, isEffectful);
    visitBounds(definition.bounds, definition.body, PARAMETER_REACH, scope, isEffectful);
  };
  const visit = (
    node: Expression,
    scope: ReadonlyMap<string, number>,
    isEffectful: boolean,
  ): void => {
    if (isEffectful && node.kind === "Apply") {
      node.args.forEach((arg) => {
        if (isOperatorName(arg, scope, environment)) addValue([arg], scope, true);
      });
    }
    switch (node.kind) {
      case "Lambda":
        addValue([node.body], scope, isEffectful);
        return visit(node.body, bindNames(scope, node.params, PARAMETER_REACH), isEffectful);
      case "Let": {
        const isRecursive = node.definitions.some((definition) => definition.isRecursive);
        const sharedReach = isRecursive
          ? getDefinitionReach(
              node.definitions.flatMap(getDefinitionExpressions),
              scope,
              isEffectful,
            )
          : 0;
        let inner: Map<string, number> | undefined;
        node.definitions.forEach((definition) => {
          const reach = isRecursive
            ? sharedReach
            : getDefinitionReach(getDefinitionExpressions(definition), inner ?? scope, isEffectful);
          if ((reach & EFFECT_REACH) !== 0 && definition.kind === "Operator") {
            varyingBodies.add(definition.body);
          }
          if ((reach & STREAM_REACH) !== 0) streamedBodies.add(definition.body);
          if (reach !== 0) {
            inner ??= new Map(scope);
            inner.set(definition.name, isParameterized(definition) ? reach | OPERATOR_NAME : reach);
          }
        });
        const bodyScope = inner ?? scope;
        node.definitions.forEach((definition) =>
          visitDefinition(definition, bodyScope, isEffectful),
        );
        return visit(node.body, bodyScope, isEffectful);
      }
      case "FunctionConstruction":
        addBody([node.body], node.body, scope, isEffectful);
        return visitBounds(node.bounds, node.body, PARAMETER_REACH, scope, isEffectful);
      case "Forall":
      case "Exists":
        return visitBounds(node.bounds, node.body, 0, scope, isEffectful);
      case "SetMap":
        return visitBounds(node.bounds, node.expression, 0, scope, isEffectful);
      case "SetFilter":
        addBody([node.bound.set, node.predicate], node.predicate, scope, isEffectful);
        return visitBounds([node.bound], node.predicate, PARAMETER_REACH, scope, isEffectful);
      case "Choose":
        return node.set
          ? visitBounds(
              [{ pattern: node.pattern, set: node.set }],
              node.body,
              0,
              scope,
              isEffectful,
            )
          : visit(node.body, scope, isEffectful);
      default:
        return getChildren(node).forEach((child) => visit(child, scope, isEffectful));
    }
  };
  // A definition that reaches no effect makes no body vary but one that reaches a parameter, which
  // varies only where an effectful value exists, so its body is walked only then, or where it
  // streams, for the LET definitions that stream in it.
  const isStreamedDefinition = (id: number) => (effectRows.rows[id * words] & STREAMED) !== 0;
  const visitBody = (definition: Definition, isEffectful: boolean) => {
    if (!environment.bodyValues.has(definition.body)) {
      visitDefinition(definition, new Map(), isEffectful);
    }
  };
  const own = definitions.slice(offset);
  own.forEach((definition, index) => {
    if (isEffectfulDefinition(offset + index)) visitBody(definition, true);
  });
  assumptions.forEach((assumption) => visit(assumption, new Map(), hasEffect([assumption])));
  const isEveryBodyWalked = hasEffectfulValue || isComplete;
  own.forEach((definition, index) => {
    const id = offset + index;
    if (isEffectfulDefinition(id)) return;
    if (isEveryBodyWalked || isStreamedDefinition(id)) visitBody(definition, false);
  });
  return {
    bodies: varyingBodies,
    parameterBodies: new Set(parameterBodies),
    hasEffectfulValue,
    streamedBodies,
  };
};

export const isConstantLevel = (definition: Definition, environment: Environment) =>
  (getRow(definition, environment)[0] & STARTUP_MASK) === 0;

export const isEvaluatedAtStartup = (definition: Definition, environment: Environment) =>
  (getRow(definition, environment)[0] & ABOVE_CONSTANT_BOUND) === 0;

export const isReevaluationShown = (definition: Definition, environment: Environment) =>
  (getRow(definition, environment)[0] & (REEVALUATION_SHOWN | STARTUP_MASK)) !== 0;

const EFFECT_FLAGS = {
  any: IMPURE,
  repeated: REPEATED_EFFECT,
  streamed: STREAMED,
  replayed: EFFECT_MASK,
  varying: EFFECT_MASK,
  // An action's LET definition that reaches any effect, an Assert among them, evaluates again at
  // each reference, as TLC's does. A kept value of one that runs a program on JS.tla misses its
  // cache in the operators it's passed to, which then ran the program again, under KeepLazy.
  reevaluated: IMPURE | RANDOM,
};

export const isExpressionImpure = (
  expressions: Expression[],
  environment: Environment,
  effect: keyof typeof EFFECT_FLAGS,
) => (getExpressionsRow(expressions, environment)[0] & EFFECT_FLAGS[effect]) !== 0;

export const hasEffectfulDefinition = (environment: Environment) => {
  const facts = environment.facts;
  for (let id = 0; id < facts.ids.size; id++) {
    if ((facts.rows[id * facts.words] & EFFECT_MASK) !== 0) return true;
  }
  return false;
};

export const isBodyVarying = (
  expressions: Expression[],
  body: Expression,
  environment: Environment,
) =>
  environment.facts.isVaryingBody(body) || isExpressionImpure(expressions, environment, "varying");

export const isImpureDefinition = (
  definition: Definition,
  environment: Environment,
  effect: keyof typeof EFFECT_FLAGS = "any",
) =>
  ((environment.facts.getLetEffects(definition) ?? getRow(definition, environment)[0]) &
    EFFECT_FLAGS[effect]) !==
  0;

export const isDefinitionVarying = (definition: Definition, environment: Environment) =>
  environment.facts.isVaryingBody(definition.body) ||
  isImpureDefinition(definition, environment, "varying");

export const isDefinitionStreamed = (definition: Definition, environment: Environment) =>
  environment.facts.isStreamedBody(definition.body) ||
  isImpureDefinition(definition, environment, "streamed");

export const isTlcEvalReached = (expression: Expression, environment: Environment) =>
  (getExpressionsRow([expression], environment)[0] & TLC_EVAL) !== 0;

export const getDefinitionLevel = (definition: Definition, environment: Environment) => {
  const flags = getRow(definition, environment)[0] & TEMPORAL_LEVEL_FLAGS;
  return flags === TEMPORAL_LEVEL_FLAGS
    ? TEMPORAL_LEVEL
    : flags === ACTION_LEVEL_FLAGS
      ? ACTION_LEVEL
      : flags === VARIABLE_LEVEL_FLAGS
        ? VARIABLE_LEVEL
        : CONSTANT_LEVEL;
};

const toVariables = (row: Uint32Array) => {
  const variables: number[] = [];
  for (let word = 1; word < row.length; word++) {
    for (let bits = row[word]; bits !== 0; bits &= bits - 1) {
      variables.push(((word - 1) << 5) + (31 - Math.clz32(bits & -bits)));
    }
  }
  return variables;
};

export const getReadVariables = (
  expression: Expression,
  environment: Environment,
): number[] | undefined => {
  const row = getExpressionsRow([expression], environment);
  return row[0] & READS_IMPURE ? undefined : toVariables(row);
};

export const isNonconstant = (expression: Expression, environment: Environment) =>
  (getExpressionsRow([expression], environment)[0] & NONCONSTANT) !== 0;
