import {
  forEachChild,
  forEachDefinitionExpression,
  getChildren,
  getDefinitionExpressions,
  getLastChild,
  getReferencedName,
  isLocallyResolved,
  someChild,
  someChildBeforeLast,
  type Bound,
  type Definition,
  type Expression,
} from "./ast";
import type { Builtin, Closure, Environment } from "./evaluate";
import { hasSubstitutedName, substitutionFrames } from "./instances";
import {
  CODE_KINDS,
  createLazyArrayProxy,
  type DeferredBodyGroup,
  getBuiltBody,
  getDeferredBodyGroup,
  getDefinitionNameTable,
  getLazyArrayGetter,
  getLazyBodiesGroup,
  getLazyBodiesTree,
  getLazyDefinitionList,
  getLazyStoredBody,
  isPureConstantLazyDefinition,
  type LazyBodies,
  type LazyDefinitionList,
  type LazyStoredCode,
  type StoredCodeView,
} from "./lazy-body";
import { ACTION_LEVEL, CONSTANT_LEVEL, TEMPORAL_LEVEL, VARIABLE_LEVEL } from "./levels";
import { getBoundNames } from "./resolve";

interface NumbersType<Numbers> {
  new (buffer: SharedArrayBuffer): Numbers;
  readonly BYTES_PER_ELEMENT: number;
}

export const shareNumbers = <Numbers extends Uint8Array | Uint16Array | Int32Array | Uint32Array>(
  ArrayType: NumbersType<Numbers>,
  numbers: ArrayLike<number>,
) => {
  const shared = new ArrayType(new SharedArrayBuffer(numbers.length * ArrayType.BYTES_PER_ELEMENT));
  shared.set(numbers);
  return shared;
};

interface DefinitionNames extends Pick<
  Environment,
  | "definitions"
  | "theorems"
  | "substitutions"
  | "constants"
  | "bodyValues"
  | "boundSubstitutions"
  | "variableIndex"
  | "originalNames"
  | "builtins"
  | "variables"
  | "replacedDefinitions"
> {}

const isLetSubstitute = (definition: Definition) => "isLetSubstitute" in definition;

const getAnalyzedDefinition = (environment: DefinitionNames, key: string) =>
  environment.definitions.get(key) ??
  (environment.builtins.get(key)?.isReplacedBodyAnalyzed === true
    ? environment.replacedDefinitions.get(key)
    : undefined);

const getFactExpressions = (definition: Definition, environment: DefinitionNames) =>
  environment.bodyValues.has(definition.body) ? [] : getDefinitionExpressions(definition);

export interface DefinitionFacts {
  ids: ReadonlyMap<Definition, number>;
  definitions: readonly Definition[];
  getLazyIdAtPos?: (group: LazyBodies, pos: number) => number;
  rows: Uint32Array;
  words: number;
  hasTlcEval: boolean;
  hasEffectful: boolean;
  getShownExcept: (definition: Definition) => boolean | undefined;
  isFastDeferrableStartup: (id: number) => boolean;
  /** 0 = non-constant (skip at startup), 1 = deferrable constant, 2 = needs full check */
  getFastStartupStatus: (id: number) => 0 | 1 | 2;
  getLetEffects: (definition: Definition) => number | undefined;
  getReplayedDefinitions: () => readonly Definition[];
  isVaryingBody: (body: Expression) => boolean;
  isStreamedBody: (body: Expression) => boolean;
}

interface VaryingParts {
  bodies: ReadonlySet<Expression>;
  hasEffectfulValue: boolean;
  getWalked: () => WalkedBodies;
}

interface WalkedBodies {
  parameterBodies: ReadonlySet<Expression>;
  streamedBodies: ReadonlySet<Expression>;
}

interface EffectRows {
  ids: ReadonlyMap<Definition, number>;
  effects: Uint32Array;
  rows: Uint32Array;
  local: Uint32Array;
  words: number;
  lazyGroup?: LazyBodies;
  lazyBase?: number;
  lazyEnd?: number;
  lazyExtraIds?: readonly number[];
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
const LEVEL_READ = 4096;
const TRACE_READ = 8192;
const HAS_EXCEPT = 16384;
const HAS_EXCEPT_READY = 32768;
const NO_BODY_CONSTRUCT = 65536;
const NON_PRINT_EFFECT = 131072;
const SHOWN_EXCEPT_MASK = HAS_EXCEPT | REPEATED_EFFECT | RANDOM;

const PARAMETER_REACH = 1;
const EFFECT_REACH = 2;
const OPERATOR_NAME = 4;
const STREAM_REACH = 8;

const getOwnFlags = (node: Expression) => {
  switch (node.kind) {
    case "Prime":
    case "Unchanged":
    case "BoxAction":
    case "AngleAction":
      return ACTION_LEVEL_FLAGS | READS_IMPURE;
    case "Enabled":
    case "EnabledVariable":
      return VARIABLE_LEVEL_FLAGS | READS_IMPURE;
    case "Always":
    case "Eventually":
    case "WeakFairness":
    case "StrongFairness":
      return TEMPORAL_LEVEL_FLAGS | READS_IMPURE;
    case "UnboundedQuantifier":
      return node.isTemporal === true ? TEMPORAL_LEVEL_FLAGS : 0;
    case "Apply":
      return node.operator === "\\cdot"
        ? ACTION_LEVEL_FLAGS
        : node.operator === "~>" || node.operator === "-+->"
          ? TEMPORAL_LEVEL_FLAGS
          : 0;
    default:
      return 0;
  }
};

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
  "Deserialize",
  "IOSerialize",
  "IODeserialize",
  "CBORSerialize",
  "CBORDeserialize",
  "CSVWrite",
  "CSVWriteRecord",
  "CSVRead",
  "CSVRecords",
]);

const STREAMED_BUILTINS = new Set(["UNION", "\\cup"]);

const RANDOM_BUILTINS = new Set(["RandomSubset", "RandomSetOfSubsets", "RandomSubsetSet"]);

export const isVaryingBuiltin = (name: string) =>
  IMPURE_BUILTINS.has(name) || RANDOM_BUILTINS.has(name);

interface ReplacedReference {
  name: string;
  flags: number;
  owner: number;
}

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
  row[0] = HAS_EXCEPT_READY;
  const names: string[] = [];
  const callees: Definition[] = [];
  const edgeFlags: number[] = [];
  const owners: number[] = [];
  const replacedReferences: ReplacedReference[] = [];
  let owner = -1;
  const addEffects = (effects: number) => {
    row[0] |= effects;
    if (owner !== -1 && lets) lets.effects[owner] |= effects;
  };
  let contexts: Map<Expression, number> | undefined;
  const hasSubstitutions = environment.substitutions.size > 0;
  const hasConstants = environment.constants.size > 0;
  const hasVariables = environment.variableIndex.size > 0;
  const hasOriginalNames = environment.originalNames.size > 0;
  const hasTheorems = environment.theorems.size > 0;
  const hasReplacedDefinitions = environment.replacedDefinitions.size > 0;
  const hasSubstitutedFrames = hasVariables && !substitutionFrames.isEmpty;
  let curLevel = true;
  let curOpArg = false;
  let curSubs: ReadonlyMap<string, Substitute> | undefined;
  const visitChild = (child: Expression) => visit(child, curLevel, curOpArg, curSubs);
  const visit = (
    outerNode: Expression,
    isOuterLevelCounted: boolean,
    isOperatorArgument: boolean,
    outerSubstitutes: ReadonlyMap<string, Substitute> | undefined,
  ) => {
    let node = outerNode;
    let isLevelCounted = isOuterLevelCounted;
    let substitutes = outerSubstitutes;
    for (;;) {
      const kind = node.kind;
      if (kind === "Number" || kind === "String" || kind === "Decimal" || kind === "ExceptAt") {
        if (hasSubstitutedFrames && hasSubstitutedName(node, environment.variableIndex)) {
          if (!isOperatorArgument) row[0] |= ABOVE_CONSTANT_BOUND;
          if (isLevelCounted) row[0] |= VARIABLE_LEVEL_FLAGS;
        }
        return;
      }
      if (
        kind === "Record" ||
        kind === "RecordSet" ||
        kind === "Tuple" ||
        kind === "SetEnumeration" ||
        kind === "And" ||
        kind === "Or" ||
        kind === "If" ||
        kind === "FieldAccess" ||
        kind === "FunctionApplication" ||
        kind === "Case"
      ) {
        if (hasSubstitutedFrames && hasSubstitutedName(node, environment.variableIndex)) {
          if (!isOperatorArgument) row[0] |= ABOVE_CONSTANT_BOUND;
          if (isLevelCounted) row[0] |= VARIABLE_LEVEL_FLAGS;
        }
        switch (kind) {
          case "Record":
          case "RecordSet": {
            const fields = node.fields;
            for (let index = 0; index < fields.length; index++) {
              visit(fields[index].value, isLevelCounted, isOperatorArgument, substitutes);
            }
            return;
          }
          case "Tuple":
          case "SetEnumeration": {
            const elements = node.elements;
            for (let index = 0; index < elements.length; index++) {
              visit(elements[index], isLevelCounted, isOperatorArgument, substitutes);
            }
            return;
          }
          case "And":
          case "Or": {
            const operands = node.operands;
            for (let index = 0; index < operands.length; index++) {
              visit(operands[index], isLevelCounted, isOperatorArgument, substitutes);
            }
            return;
          }
          case "If":
            visit(node.condition, isLevelCounted, isOperatorArgument, substitutes);
            visit(node.consequent, isLevelCounted, isOperatorArgument, substitutes);
            node = node.alternative;
            continue;
          case "FieldAccess":
            visit(node.record, isLevelCounted, isOperatorArgument, substitutes);
            return;
          case "FunctionApplication": {
            visit(node.function, isLevelCounted, isOperatorArgument, substitutes);
            const args = node.args;
            for (let index = 0; index < args.length; index++) {
              visit(args[index], isLevelCounted, isOperatorArgument, substitutes);
            }
            return;
          }
          case "Case": {
            const arms = node.arms;
            for (let index = 0; index < arms.length; index++) {
              visit(arms[index].condition, isLevelCounted, isOperatorArgument, substitutes);
              visit(arms[index].body, isLevelCounted, isOperatorArgument, substitutes);
            }
            if (node.other !== undefined) {
              visit(node.other, isLevelCounted, isOperatorArgument, substitutes);
            }
            return;
          }
        }
      }
      if (kind === "Except") row[0] |= HAS_EXCEPT;
      if (kind === "Selection") {
        contexts ??= new Map();
        const seen = contexts.get(node.expression) ?? 0;
        const context = isLevelCounted ? (isOperatorArgument ? 1 : 2) : isOperatorArgument ? 4 : 8;
        if ((seen & context) !== 0) return;
        contexts.set(node.expression, seen | context);
      }
      // TLC's getLevelBound takes an operator argument for a constant.
      const nonconstantFlags = isOperatorArgument
        ? NONCONSTANT
        : NONCONSTANT | ABOVE_CONSTANT_BOUND;
      const ownFlags = getOwnFlags(node);
      if (ownFlags !== 0) row[0] |= nonconstantFlags | (ownFlags & READS_IMPURE);
      if (isLevelCounted) row[0] |= ownFlags & TEMPORAL_LEVEL_FLAGS;
      const isInnerLevelCounted = isLevelCounted && ownFlags === 0;
      const name = getReferencedName(node);
      const isLocal = name !== undefined && isLocallyResolved(node);
      // TLC's getLevelBoundAppl returns 1 for a name that a root variable shares.
      if (
        hasVariables &&
        ((isLocal &&
          environment.variableIndex.has(
            hasOriginalNames ? (environment.originalNames.get(name) ?? name) : name,
          )) ||
          ((hasSubstitutedFrames || (isLocal && kind === "Identifier")) &&
            hasSubstitutedName(node, environment.variableIndex)))
      ) {
        if (!isOperatorArgument) row[0] |= ABOVE_CONSTANT_BOUND;
        if (isInnerLevelCounted) row[0] |= VARIABLE_LEVEL_FLAGS;
      }
      if (name !== undefined && !isLocal) {
        const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
        // Deviation from TLC: getLevelBoundAppl reads the body of a SANY built-in that an INSTANCE substitutes for an operator constant, so processConstantDefns throws a NullPointerException on a definition that applies it.
        const builtin = environment.builtins.get(target);
        let definition = environment.definitions.get(target);
        if (definition === undefined && builtin?.isReplacedBodyAnalyzed === true) {
          definition = environment.replacedDefinitions.get(target);
        }
        const isOverridden = hasConstants && environment.constants.has(name);
        const variableIndex = hasVariables ? environment.variableIndex.get(name) : undefined;
        if (
          variableIndex !== undefined ||
          builtin?.isStateLevel ||
          (hasVariables &&
            definition !== undefined &&
            environment.variableIndex.has(definition.name))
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
          names.push(name);
          callees.push(definition);
          edgeFlags.push(
            (isOverridden ? OVERRIDDEN_EDGE : 0) |
              (isInnerLevelCounted ? LEVEL_EDGE : 0) |
              // TLC's getLevelBound reads neither an operator argument's body nor a theorem's.
              (isOperatorArgument ||
              kind === "OperatorReference" ||
              (kind === "Identifier" &&
                definition.kind === "Operator" &&
                definition.params.length > 0) ||
              (hasTheorems && environment.theorems.has(target))
                ? 0
                : BOUND_EDGE) |
              (target !== name ? SUBSTITUTE_EDGE : 0),
          );
          owners.push(owner);
        } else {
          if (hasReplacedDefinitions) {
            const replaced = environment.replacedDefinitions.get(target);
            if (replaced) {
              replacedReferences.push({
                name,
                flags:
                  (isInnerLevelCounted ? LEVEL_EDGE : 0) |
                  (isOperatorArgument ||
                  kind === "OperatorReference" ||
                  (kind === "Identifier" &&
                    replaced.kind === "Operator" &&
                    replaced.params.length > 0)
                    ? 0
                    : BOUND_EDGE),
                owner,
              });
            }
          }
          const builtinName = builtin?.name ?? target;
          const firstChar = builtinName.charCodeAt(0);
          const isPotentialSpecial =
            (firstChar >= 65 && firstChar <= 90) || firstChar === 92 || firstChar === 110;
          const isImpure =
            builtin?.isStateLevel === true ||
            (isPotentialSpecial && IMPURE_BUILTINS.has(builtinName));
          if (isImpure) {
            const isLevelRead =
              builtinName === "TLCGet" &&
              node.kind === "Apply" &&
              node.args.length === 1 &&
              node.args[0].kind === "String" &&
              node.args[0].value === "level";
            const isPrint = builtinName === "Print" || builtinName === "PrintT";
            addEffects(
              IMPURE |
                (builtinName === "Assert"
                  ? 0
                  : isLevelRead
                    ? LEVEL_READ
                    : isPrint
                      ? REPEATED_EFFECT
                      : REPEATED_EFFECT | NON_PRINT_EFFECT) |
                (builtinName === "Trace" ? TRACE_READ : 0),
            );
          }
          if (isPotentialSpecial) {
            if (STREAMED_BUILTINS.has(builtinName)) addEffects(STREAMED);
            const isRandom = builtin !== undefined && RANDOM_BUILTINS.has(builtin.name);
            if (isRandom) addEffects(RANDOM);
            if (builtinName === "TLCEval") addEffects(TLC_EVAL);
            if (!isOverridden && (isImpure || isRandom)) row[0] |= READS_IMPURE;
          } else if (!isOverridden && isImpure) {
            row[0] |= READS_IMPURE;
          }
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
      const substitute = isLocal && substitutes !== undefined ? substitutes.get(name) : undefined;
      if (substitute) {
        visit(substitute.body, isInnerLevelCounted, isOperatorArgument, substitute.substitutes);
      }
      if (kind === "Identifier" || kind === "OperatorReference") return;
      if (kind === "Apply") {
        const args = node.args;
        for (let index = 0; index < args.length; index++) {
          visit(args[index], isInnerLevelCounted, isOperatorArgument, substitutes);
        }
        return;
      }
      // TLC's SubstInNode binds an instance's substitute lazily, so its level counts only where the instanced definition reads it.
      let isSpecialLet = false;
      if (kind === "Let") {
        if (environment.boundSubstitutions.lets.has(node)) {
          isSpecialLet = true;
        } else {
          const letDefinitions = node.definitions;
          for (let index = 0; index < letDefinitions.length; index++) {
            const letDefinition = letDefinitions[index];
            if (isLetSubstitute(letDefinition) || "standardDefinition" in letDefinition) {
              isSpecialLet = true;
              break;
            }
          }
        }
      }
      if (kind === "Let" && isSpecialLet) {
        const isBound = environment.boundSubstitutions.lets.has(node);
        const innerSubstitutes = new Map(substitutes);
        for (const definition of node.definitions) {
          if (isBound || isLetSubstitute(definition)) {
            innerSubstitutes.set(definition.name, { body: definition.body, substitutes });
          }
        }
        for (const definition of node.definitions) {
          if (isBound || isLetSubstitute(definition)) continue;
          // TLC's getLevelBound reads a standard operator's TLA+ definition, not the builtin a LET instance's alias forwards to.
          if ("standardDefinition" in definition) {
            visit(definition.body, isInnerLevelCounted, true, innerSubstitutes);
            for (const expression of getDefinitionExpressions(definition.standardDefinition))
              visit(expression, false, isOperatorArgument, undefined);
            continue;
          }
          for (const child of getDefinitionExpressions(definition))
            visit(child, isInnerLevelCounted, isOperatorArgument, innerSubstitutes);
        }
        node = node.body;
        isLevelCounted = isInnerLevelCounted;
        substitutes = innerSubstitutes;
        continue;
      }
      if (node.kind !== "Let") {
        const prevLevel = curLevel;
        const prevOpArg = curOpArg;
        const prevSubs = curSubs;
        curLevel = isInnerLevelCounted;
        curOpArg = isOperatorArgument || kind === "Lambda";
        curSubs = substitutes;
        forEachChild(node, visitChild);
        curLevel = prevLevel;
        curOpArg = prevOpArg;
        curSubs = prevSubs;
        return;
      }
      const outer = owner;
      const prevLevel = curLevel;
      const prevOpArg = curOpArg;
      const prevSubs = curSubs;
      curLevel = isInnerLevelCounted;
      curOpArg = isOperatorArgument;
      curSubs = substitutes;
      const definitions = node.definitions;
      for (let index = 0; index < definitions.length; index++) {
        const definition = definitions[index];
        if (lets) {
          owner = lets.parents.push(outer) - 1;
          lets.effects.push(0);
          lets.numbers.set(definition, owner);
        }
        forEachDefinitionExpression(definition, visitChild);
        owner = outer;
      }
      curLevel = prevLevel;
      curOpArg = prevOpArg;
      curSubs = prevSubs;
      node = node.body;
      isLevelCounted = isInnerLevelCounted;
    }
  };
  for (const expression of expressions) visit(expression, true, false, undefined);
  return { row, names, callees, edgeFlags, owners, replacedReferences };
};

export const getReferencedDefinitions = (expressions: Expression[], environment: Environment) => {
  const local = collectLocalFacts(expressions, environment, environment.facts.words);
  return [
    ...local.callees,
    ...local.replacedReferences.flatMap((reference) => {
      const replaced = environment.replacedDefinitions.get(
        environment.substitutions.get(reference.name) ?? reference.name,
      );
      return replaced === undefined ? [] : [replaced];
    }),
  ];
};

export const createDefinitionReferenceScanner = (environment: Environment) => {
  const definitions = environment.definitions;
  const replacedDefinitions = environment.replacedDefinitions;
  const substitutions = environment.substitutions;
  const hasSubstitutions = substitutions.size > 0;
  interface StoredCache {
    readonly localCounts: Int32Array;
    localUndo: Int32Array;
    readonly resolved: (Definition | null | undefined)[];
    readonly resolvedReplaced: (Definition | null | undefined)[];
    walkStack: Int32Array;
  }
  const caches = new WeakMap<LazyStoredCode, StoredCache>();
  const getCache = (stored: LazyStoredCode): StoredCache => {
    let cache = caches.get(stored);
    if (cache === undefined) {
      const textCount = stored.code.texts.length;
      cache = {
        localCounts: new Int32Array(textCount),
        localUndo: new Int32Array(64),
        resolved: new Array<Definition | null | undefined>(textCount),
        resolvedReplaced: new Array<Definition | null | undefined>(textCount),
        walkStack: new Int32Array(256),
      };
      caches.set(stored, cache);
    }
    return cache;
  };
  const scanLazyStored = (
    stored: LazyStoredCode,
    tree: number,
    onDefinition: (definition: Definition) => void,
  ): boolean => {
    const accepted = stored.accepted;
    if (accepted === undefined) return false;
    const code = stored.code;
    const kinds = code.kinds;
    const names = code.names;
    const firsts = code.firsts;
    const counts = code.counts;
    const operands = code.operands;
    const texts = code.texts;
    const cache = getCache(stored);
    const localCounts = cache.localCounts;
    const resolved = cache.resolved;
    const resolvedReplaced = cache.resolvedReplaced;
    let localUndo = cache.localUndo;
    let localDepth = 0;
    const pushLocal = (textId: number) => {
      localCounts[textId]++;
      if (localDepth === localUndo.length) {
        const next = new Int32Array(localUndo.length * 2);
        next.set(localUndo);
        localUndo = next;
        cache.localUndo = next;
      }
      localUndo[localDepth++] = textId;
    };
    const unwindLocals = (targetDepth: number) => {
      while (localDepth > targetDepth) {
        localCounts[localUndo[--localDepth]]--;
      }
    };
    const resolveText = (textId: number) => {
      let def = resolved[textId];
      if (def === undefined) {
        const raw = texts[textId];
        const key = accepted.getKey(raw);
        const target = hasSubstitutions ? (substitutions.get(key) ?? key) : key;
        def = definitions.get(target) ?? null;
        resolved[textId] = def;
        resolvedReplaced[textId] = replacedDefinitions.get(target) ?? null;
      }
      if (def !== null) onDefinition(def);
      const rep = resolvedReplaced[textId];
      if (rep !== null && rep !== undefined) onDefinition(rep);
    };
    const growStack = (needed: number) => {
      let cap = cache.walkStack.length;
      while (cap < needed) cap *= 2;
      const next = new Int32Array(cap);
      next.set(cache.walkStack);
      cache.walkStack = next;
      return next;
    };
    let walkSp = 0;
    const walk = (startNode: number) => {
      const baseSp = walkSp;
      let sp = baseSp;
      let stack = cache.walkStack;
      let stackCap = stack.length;
      let node = startNode;
      for (;;) {
        const kind = kinds[node];
        if (
          kind === CODE_KINDS.Number ||
          kind === CODE_KINDS.String ||
          kind === CODE_KINDS.Units ||
          kind === CODE_KINDS.ExceptAt
        ) {
          if (sp === baseSp) break;
          node = stack[--sp];
          continue;
        }
        if (kind === CODE_KINDS.Identifier) {
          const textId = names[node];
          if (localCounts[textId] === 0) resolveText(textId);
          if (sp === baseSp) break;
          node = stack[--sp];
          continue;
        }
        const first = firsts[node];
        const count = counts[node];
        if (kind === CODE_KINDS.Apply) {
          const textId = names[node];
          if (localCounts[textId] === 0) resolveText(textId);
          if (count === 1) {
            node = operands[first];
            continue;
          }
          if (count > 1) {
            const extra = count - 1;
            if (sp + extra > stackCap) {
              stack = growStack(sp + extra);
              stackCap = stack.length;
            }
            for (let slot = first + extra; slot > first; slot--) stack[sp++] = operands[slot];
            node = operands[first];
            continue;
          }
          if (sp === baseSp) break;
          node = stack[--sp];
          continue;
        }
        if (kind === CODE_KINDS.FieldAccess) {
          node = operands[first];
          continue;
        }
        if (kind === CODE_KINDS.Let) {
          const defEnd = first + count - 1;
          const savedDepth = localDepth;
          walkSp = sp;
          for (let slot = first; slot < defEnd; slot++) {
            const innerDef = operands[slot];
            const innerFirst = firsts[innerDef];
            const innerParams = counts[innerDef] - 1;
            const innerDepth = localDepth;
            for (let p = 0; p < innerParams; p++) pushLocal(names[operands[innerFirst + p]]);
            walk(operands[innerFirst + innerParams]);
            unwindLocals(innerDepth);
            pushLocal(names[innerDef]);
          }
          walk(operands[defEnd]);
          unwindLocals(savedDepth);
          stack = cache.walkStack;
          stackCap = stack.length;
          if (sp === baseSp) break;
          node = stack[--sp];
          continue;
        }
        if (kind === CODE_KINDS.Record) {
          if (count > 0) {
            const extra = count - 1;
            if (extra > 0) {
              if (sp + extra > stackCap) {
                stack = growStack(sp + extra);
                stackCap = stack.length;
              }
              for (let slot = first + extra; slot > first; slot--) {
                stack[sp++] = operands[firsts[operands[slot]]];
              }
            }
            node = operands[firsts[operands[first]]];
            continue;
          }
          if (sp === baseSp) break;
          node = stack[--sp];
          continue;
        }
        if (kind === CODE_KINDS.Except) {
          for (let slot = first + count - 1; slot > first; slot--) {
            const update = operands[slot];
            const updateFirst = firsts[update];
            const steps = counts[update] - 1;
            if (sp + 1 > stackCap) {
              stack = growStack(sp + 1);
              stackCap = stack.length;
            }
            stack[sp++] = operands[updateFirst + steps];
            for (let idx = updateFirst + steps - 1; idx >= updateFirst; idx--) {
              const step = operands[idx];
              if (kinds[step] !== CODE_KINDS.FieldStep) {
                const stepFirst = firsts[step];
                const stepCount = counts[step];
                if (sp + stepCount > stackCap) {
                  stack = growStack(sp + stepCount);
                  stackCap = stack.length;
                }
                for (let arg = stepFirst + stepCount - 1; arg >= stepFirst; arg--) {
                  stack[sp++] = operands[arg];
                }
              }
            }
          }
          node = operands[first];
          continue;
        }
        if (kind === CODE_KINDS.FunctionConstruction || kind === CODE_KINDS.Exists) {
          const bodySlot = first + count - 1;
          walkSp = sp;
          for (let slot = first; slot < bodySlot; slot++) {
            walk(operands[firsts[operands[slot]]]);
          }
          const savedDepth = localDepth;
          for (let slot = first; slot < bodySlot; slot++) pushLocal(names[operands[slot]]);
          walk(operands[bodySlot]);
          unwindLocals(savedDepth);
          stack = cache.walkStack;
          stackCap = stack.length;
          if (sp === baseSp) break;
          node = stack[--sp];
          continue;
        }
        if (count === 1) {
          node = operands[first];
          continue;
        }
        if (count > 1) {
          const extra = count - 1;
          if (sp + extra > stackCap) {
            stack = growStack(sp + extra);
            stackCap = stack.length;
          }
          for (let slot = first + extra; slot > first; slot--) stack[sp++] = operands[slot];
          node = operands[first];
          continue;
        }
        if (sp === baseSp) break;
        node = stack[--sp];
      }
      walkSp = baseSp;
    };
    const defNode = stored.definitionNodes[tree];
    const defFirst = firsts[defNode];
    const paramCount = counts[defNode] - 1;
    for (let p = 0; p < paramCount; p++) pushLocal(names[operands[defFirst + p]]);
    walk(stored.bodyNodes[tree]);
    unwindLocals(0);
    return true;
  };
  return (definition: Definition, onDefinition: (target: Definition) => void) => {
    if (definition.kind === "Operator") {
      const lazyStored = getLazyStoredBody(definition);
      if (
        lazyStored !== undefined &&
        scanLazyStored(lazyStored.stored, lazyStored.tree, onDefinition)
      ) {
        return;
      }
    }
    const referenced = getReferencedDefinitions(getDefinitionExpressions(definition), environment);
    for (let index = 0; index < referenced.length; index++) onDefinition(referenced[index]);
  };
};

const DESERIALIZERS = new Set(["JsonDeserialize", "ndJsonDeserialize"]);

// eslint-disable-next-line no-control-regex
const WIDE_CHAR_RE = /[^\u0000-\u00ff]/;

export const isWideString = (text: string) => WIDE_CHAR_RE.test(text);

export const isDeserializer = (name: string) => DESERIALIZERS.has(name);

interface PendingChildren {
  children: readonly Expression[];
  next: number;
  parent: PendingChildren | undefined;
}

type ResolveName = (name: string) => string;

const isWideExpression = (
  root: Expression,
  checked: Set<Expression>,
  resolveName: ResolveName | undefined,
) => {
  let expression = root;
  let pending: PendingChildren | undefined;
  for (;;) {
    if (expression.kind === "String") {
      if (isWideString(expression.value)) return true;
    } else if (expression.kind === "Identifier") {
      if (resolveName && isDeserializer(resolveName(expression.name))) return true;
    } else if (expression.kind === "Selection") {
      const selected = expression.expression;
      if (!checked.has(selected)) {
        checked.add(selected);
        expression = selected;
        continue;
      }
    } else {
      if (
        expression.kind === "Apply" &&
        isDeserializer(resolveName ? resolveName(expression.operator) : expression.operator)
      )
        return true;
      const children = getChildren(expression);
      if (children.length > 0) {
        if (children.length > 1) pending = { children, next: 1, parent: pending };
        expression = children[0];
        continue;
      }
    }
    if (pending === undefined) return false;
    expression = pending.children[pending.next++];
    if (pending.next === pending.children.length) pending = pending.parent;
  }
};

export const isWideDefinition = (
  definition: Definition,
  checked: Set<Expression>,
  resolveName?: ResolveName,
) =>
  isWideExpression(definition.body, checked, resolveName) ||
  (definition.kind === "Function" &&
    definition.bounds.some((bound) => isWideExpression(bound.set, checked, resolveName)));

export const isNarrowCode = (code: StoredCodeView) => {
  for (let node = 0; node < code.size; node++) {
    const kind = code.kinds[node];
    if (kind === CODE_KINDS.String && isWideString(code.texts[code.names[node]])) return false;
    if (kind === CODE_KINDS.Apply && isDeserializer(code.texts[code.names[node]])) return false;
  }
  return true;
};

const OVERRIDDEN_EDGE = 1;
const LEVEL_EDGE = 2;
const BOUND_EDGE = 4;
const SUBSTITUTE_EDGE = 8;

export interface PreparedFacts {
  row: Uint32Array;
  names: string[];
  edgeFlags: Uint8Array;
  owners: Int32Array;
  letParents: Int32Array;
  letEffects: Uint32Array;
  isWide: boolean;
}

export interface PackedPreparedFacts {
  words: number;
  definitionSlots: ReadonlyMap<string, number>;
  rows: Uint32Array;
  isWide: Uint8Array;
  calleeNames: readonly string[];
  edgeStarts: Int32Array;
  edgeNameIds: Int32Array;
  edgeFlags: Uint8Array;
  owners: Int32Array;
  letStarts: Int32Array;
  letParents: Int32Array;
  letEffects: Uint32Array;
}

export interface PreparedFactsTable {
  packs: readonly PackedPreparedFacts[];
  entries: ReadonlyMap<Definition, number>;
}

class PackedFactsMap extends Map<string, PreparedFacts> {
  readonly pack: PackedPreparedFacts;
  #entries: (PreparedFacts | undefined)[] | undefined;

  constructor(pack: PackedPreparedFacts) {
    super();
    this.pack = pack;
  }

  #getSlot(slot: number): PreparedFacts {
    this.#entries ??= Array.from({ length: this.pack.isWide.length });
    const existing = this.#entries[slot];
    if (existing !== undefined) return existing;
    const pack = this.pack;
    const edgeStart = pack.edgeStarts[slot];
    const edgeEnd = pack.edgeStarts[slot + 1];
    const names: string[] = [];
    for (let index = edgeStart; index < edgeEnd; index++) {
      names.push(pack.calleeNames[pack.edgeNameIds[index]]);
    }
    const letStart = pack.letStarts[slot];
    const letEnd = pack.letStarts[slot + 1];
    const entry: PreparedFacts = {
      row: pack.rows.subarray(slot * pack.words, (slot + 1) * pack.words),
      names,
      edgeFlags: pack.edgeFlags.subarray(edgeStart, edgeEnd),
      owners: pack.owners.subarray(edgeStart, edgeEnd),
      letParents: pack.letParents.subarray(letStart, letEnd),
      letEffects: pack.letEffects.subarray(letStart, letEnd),
      isWide: pack.isWide[slot] === 1,
    };
    this.#entries[slot] = entry;
    return entry;
  }

  override get size() {
    return this.pack.definitionSlots.size;
  }

  override has(name: string) {
    return this.pack.definitionSlots.has(name);
  }

  override get(name: string) {
    const slot = this.pack.definitionSlots.get(name);
    return slot === undefined ? undefined : this.#getSlot(slot);
  }

  #getAll() {
    const all = new Map<string, PreparedFacts>();
    for (const [name, slot] of this.pack.definitionSlots) all.set(name, this.#getSlot(slot));
    return all;
  }

  override forEach(
    callback: (value: PreparedFacts, key: string, map: Map<string, PreparedFacts>) => void,
  ) {
    for (const [key, value] of this.#getAll()) callback(value, key, this);
  }

  override entries() {
    return this.#getAll().entries();
  }

  override keys() {
    return this.pack.definitionSlots.keys();
  }

  override values() {
    return this.#getAll().values();
  }

  override [Symbol.iterator]() {
    return this.entries();
  }
}

export const createPackedFactsMap = (
  pack: PackedPreparedFacts,
): ReadonlyMap<string, PreparedFacts> => new PackedFactsMap(pack);

export const getPackedPreparedFacts = (
  facts: ReadonlyMap<string, PreparedFacts> | undefined,
): PackedPreparedFacts | undefined => (facts instanceof PackedFactsMap ? facts.pack : undefined);

const PACK_SLOT_BITS = 20;
const PACK_SLOT_MASK = (1 << PACK_SLOT_BITS) - 1;

export const packPreparedFacts = (
  definitions: readonly Definition[],
  environment: DefinitionNames,
  words: number,
): PackedPreparedFacts => {
  const count = definitions.length;
  const definitionSlots = new Map<string, number>();
  const rows = new Uint32Array(count * words);
  const isWide = new Uint8Array(count);
  const calleeNames: string[] = [];
  const calleeNameIds = new Map<string, number>();
  const edgeStarts = new Int32Array(count + 1);
  const edgeNameIds: number[] = [];
  const edgeFlags: number[] = [];
  const owners: number[] = [];
  const letStarts = new Int32Array(count + 1);
  const letParents: number[] = [];
  const letEffects: number[] = [];
  const getCalleeNameId = (name: string) => {
    const known = calleeNameIds.get(name);
    if (known !== undefined) return known;
    const nextId = calleeNames.length;
    calleeNameIds.set(name, nextId);
    calleeNames.push(name);
    return nextId;
  };
  for (let slot = 0; slot < count; slot++) {
    const definition = definitions[slot];
    definitionSlots.set(definition.name, slot);
    edgeStarts[slot] = edgeNameIds.length;
    letStarts[slot] = letParents.length;
    const lets: LetColumns = { numbers: new Map(), parents: [], effects: [] };
    const local = collectLocalFacts(
      getFactExpressions(definition, environment),
      environment,
      words,
      lets,
    );
    rows.set(local.row, slot * words);
    isWide[slot] = isWideDefinition(definition, new Set()) ? 1 : 0;
    for (let index = 0; index < local.names.length; index++) {
      edgeNameIds.push(getCalleeNameId(local.names[index]));
      edgeFlags.push(local.edgeFlags[index] & (LEVEL_EDGE | BOUND_EDGE));
      owners.push(local.owners[index]);
    }
    const replaced = local.replacedReferences;
    for (let index = 0; index < replaced.length; index++) {
      const reference = replaced[index];
      edgeNameIds.push(getCalleeNameId(reference.name));
      edgeFlags.push(reference.flags);
      owners.push(reference.owner);
    }
    for (let index = 0; index < lets.parents.length; index++) {
      letParents.push(lets.parents[index]);
      letEffects.push(lets.effects[index]);
    }
  }
  edgeStarts[count] = edgeNameIds.length;
  letStarts[count] = letParents.length;
  return {
    words,
    definitionSlots,
    rows,
    isWide,
    calleeNames,
    edgeStarts,
    edgeNameIds: Int32Array.from(edgeNameIds),
    edgeFlags: Uint8Array.from(edgeFlags),
    owners: Int32Array.from(owners),
    letStarts,
    letParents: Int32Array.from(letParents),
    letEffects: Uint32Array.from(letEffects),
  };
};

interface ResolvedPack {
  calleeIds: Int32Array;
  extraFlags: Uint8Array;
}

const resolvePreparedPack = (
  pack: PackedPreparedFacts,
  environment: DefinitionNames,
  ids: ReadonlyMap<Definition, number>,
  extraIds: ReadonlyMap<Definition, number>,
  hasExtraReplaced: boolean,
): ResolvedPack => {
  const names = pack.calleeNames;
  const count = names.length;
  const calleeIds = new Int32Array(count);
  const extraFlags = new Uint8Array(count);
  const hasSubstitutions = environment.substitutions.size > 0;
  const hasConstants = environment.constants.size > 0;
  for (let nameIndex = 0; nameIndex < count; nameIndex++) {
    const name = names[nameIndex];
    const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
    const callee = getAnalyzedDefinition(environment, target);
    if (callee !== undefined) {
      calleeIds[nameIndex] = ids.get(callee) ?? -1;
      extraFlags[nameIndex] =
        (hasConstants && environment.constants.has(name) ? OVERRIDDEN_EDGE : 0) |
        (hasSubstitutions && environment.substitutions.has(name) ? SUBSTITUTE_EDGE : 0);
    } else if (hasExtraReplaced) {
      const replaced = environment.replacedDefinitions.get(target);
      const extraId = replaced === undefined ? undefined : extraIds.get(replaced);
      calleeIds[nameIndex] = extraId === undefined ? -1 : -(extraId + 2);
    } else {
      calleeIds[nameIndex] = -1;
    }
  }
  return { calleeIds, extraFlags };
};

interface EdgeLists {
  starts: Int32Array;
  targets: Int32Array;
}

interface SccOrder {
  component: Int32Array;
  nodes: Int32Array;
  componentStarts: Int32Array;
  componentCount: number;
}

let sccScratchIndex = new Int32Array(0);
let sccScratchLowLink = new Int32Array(0);
let sccScratchStack = new Int32Array(0);
let sccScratchFrameNodes = new Int32Array(0);
let sccScratchFramePositions = new Int32Array(0);

const computeSccOrder = (edges: EdgeLists): SccOrder => {
  const count = edges.starts.length - 1;
  const starts = edges.starts;
  const targets = edges.targets;
  if (count > sccScratchIndex.length) {
    let cap = Math.max(4096, sccScratchIndex.length);
    while (cap < count) cap *= 2;
    sccScratchIndex = new Int32Array(cap);
    sccScratchLowLink = new Int32Array(cap);
    sccScratchStack = new Int32Array(cap);
    sccScratchFrameNodes = new Int32Array(cap);
    sccScratchFramePositions = new Int32Array(cap);
  }
  const index = sccScratchIndex;
  index.fill(-1, 0, count);
  const lowLink = sccScratchLowLink;
  const component = new Int32Array(count).fill(-1);
  const stack = sccScratchStack;
  const frameNodes = sccScratchFrameNodes;
  const framePositions = sccScratchFramePositions;
  const nodes = new Int32Array(count);
  const componentStarts = new Int32Array(count + 1);
  let stackTop = 0;
  let frameTop = 0;
  let nextIndex = 0;
  let componentCount = 0;
  let nodeOffset = 0;
  for (let root = 0; root < count; root++) {
    if (index[root] !== -1) continue;
    frameNodes[frameTop] = root;
    framePositions[frameTop] = starts[root];
    frameTop++;
    index[root] = lowLink[root] = nextIndex++;
    stack[stackTop++] = root;
    while (frameTop > 0) {
      const node = frameNodes[frameTop - 1];
      const edge = framePositions[frameTop - 1];
      if (edge < starts[node + 1]) {
        framePositions[frameTop - 1] = edge + 1;
        const callee = targets[edge];
        if (callee < 0) continue;
        if (index[callee] === -1) {
          frameNodes[frameTop] = callee;
          framePositions[frameTop] = starts[callee];
          frameTop++;
          index[callee] = lowLink[callee] = nextIndex++;
          stack[stackTop++] = callee;
        } else if (component[callee] === -1) {
          const calleeIndex = index[callee];
          if (calleeIndex < lowLink[node]) lowLink[node] = calleeIndex;
        }
        continue;
      }
      frameTop--;
      if (frameTop > 0) {
        const caller = frameNodes[frameTop - 1];
        if (lowLink[node] < lowLink[caller]) lowLink[caller] = lowLink[node];
      }
      if (lowLink[node] !== index[node]) continue;
      componentStarts[componentCount] = nodeOffset;
      for (;;) {
        const member = stack[--stackTop];
        component[member] = componentCount;
        nodes[nodeOffset++] = member;
        if (member === node) break;
      }
      componentCount++;
    }
  }
  componentStarts[componentCount] = nodeOffset;
  return { component, nodes, componentStarts, componentCount };
};

const closeMultiWord = (
  local: Uint32Array,
  words: number,
  edges: EdgeLists,
  scc: SccOrder,
  mask: number,
) => {
  const closed = local.slice();
  const starts = edges.starts;
  const targets = edges.targets;
  const component = scc.component;
  const nodes = scc.nodes;
  const componentStarts = scc.componentStarts;
  for (let comp = 0; comp < scc.componentCount; comp++) {
    const start = componentStarts[comp];
    const end = componentStarts[comp + 1];
    const first = nodes[start];
    const firstBase = first * words;
    for (let position = start; position < end; position++) {
      const member = nodes[position];
      if (member !== first) {
        const memberBase = member * words;
        closed[firstBase] |= closed[memberBase] & mask;
        for (let word = 1; word < words; word++)
          closed[firstBase + word] |= closed[memberBase + word];
      }
      for (let edge = starts[member]; edge < starts[member + 1]; edge++) {
        const callee = targets[edge];
        if (callee < 0 || component[callee] === comp) continue;
        const calleeBase = callee * words;
        closed[firstBase] |= closed[calleeBase] & mask;
        for (let word = 1; word < words; word++)
          closed[firstBase + word] |= closed[calleeBase + word];
      }
    }
    for (let position = start + 1; position < end; position++) {
      const memberBase = nodes[position] * words;
      closed[memberBase] |= closed[firstBase] & mask;
      for (let word = 1; word < words; word++)
        closed[memberBase + word] |= closed[firstBase + word];
    }
  }
  return closed;
};

const PURITY_MASK =
  IMPURE |
  REPEATED_EFFECT |
  STREAMED |
  RANDOM |
  TLC_EVAL |
  LEVEL_READ |
  TRACE_READ |
  NON_PRINT_EFFECT;
const EFFECT_MASK = REPEATED_EFFECT | RANDOM;
// TLC streams a fresh \cup or UNION as it streams the startup value.
const SHOWN_MASK = IMPURE | REPEATED_EFFECT | RANDOM | TLC_EVAL;

const collectEdges = (
  definition: Definition,
  environment: DefinitionNames,
  words: number,
  lets: LetColumns,
  addEdge: (callee: Definition, flags: number, owner: number) => void,
  addReplacedEdge?: (callee: Definition) => void,
) => {
  const facts = collectLocalFacts(
    getFactExpressions(definition, environment),
    environment,
    words,
    lets,
  );
  for (let edge = 0; edge < facts.callees.length; edge++)
    addEdge(facts.callees[edge], facts.edgeFlags[edge], facts.owners[edge]);
  if (addReplacedEdge !== undefined && facts.replacedReferences.length > 0) {
    const hasSubstitutions = environment.substitutions.size > 0;
    for (let index = 0; index < facts.replacedReferences.length; index++) {
      const name = facts.replacedReferences[index].name;
      const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
      const replaced = environment.replacedDefinitions.get(target);
      if (replaced !== undefined) addReplacedEdge(replaced);
    }
  }
  return facts.row;
};
const READ_MASK = NONCONSTANT | READS_IMPURE;
const STARTUP_MASK = NONCONSTANT | ABOVE_CONSTANT_BOUND;

const isEvaluatedOnce = (definition: Definition, flags: number) =>
  definition.kind === "Operator" && definition.params.length === 0 && (flags & STARTUP_MASK) === 0;

export interface LetOwners {
  has(definition: Definition): boolean;
  get(definition: Definition): Definition | undefined;
  set(definition: Definition, owner: Definition): unknown;
}

export class LazyLetOwners implements LetOwners {
  private readonly owners = new WeakMap<Definition, Definition>();
  private pending: Definition[] = [];

  defer(definition: Definition): void {
    this.pending.push(definition);
  }

  private flush(): void {
    const pending = this.pending;
    const count = pending.length;
    if (count === 0) return;
    this.pending = [];
    const owners = this.owners;
    for (let index = 0; index < count; index++) {
      noteLetOwners(pending[index], owners);
    }
  }

  has(definition: Definition): boolean {
    if (this.owners.has(definition)) return true;
    if (this.pending.length === 0) return false;
    this.flush();
    return this.owners.has(definition);
  }

  get(definition: Definition): Definition | undefined {
    const found = this.owners.get(definition);
    if (found !== undefined || this.pending.length === 0) return found;
    this.flush();
    return this.owners.get(definition);
  }

  set(definition: Definition, owner: Definition): this {
    this.owners.set(definition, owner);
    return this;
  }
}

export const noteLetOwners = (definition: Definition, letOwners: LetOwners) => {
  if (isPureConstantLazyDefinition(definition)) return;
  const visit = (node: Expression): void => {
    if (node.kind === "Let") {
      const definitions = node.definitions;
      for (let index = 0; index < definitions.length; index++) {
        const inner = definitions[index];
        letOwners.set(inner, definition);
        forEachDefinitionExpression(inner, visit);
      }
      visit(node.body);
      return;
    }
    forEachChild(node, visit);
  };
  forEachDefinitionExpression(definition, visit);
};

const collectLetDefinitions = (
  definition: Definition,
  environment: DefinitionNames,
  words: number,
) => {
  const lets: LetColumns = { numbers: new Map(), parents: [], effects: [] };
  collectLocalFacts(getFactExpressions(definition, environment), environment, words, lets);
  const numbered: (Definition | undefined)[] = Array.from({ length: lets.parents.length });
  for (const [inner, number] of lets.numbers) {
    numbered[number] = inner;
  }
  return numbered;
};

export interface LocalFacts {
  rows: Uint32Array;
  edgeStarts: Int32Array;
  callees: Int32Array;
  edgeFlags: Uint8Array;
  owners: Int32Array;
  letStarts: Int32Array;
  letParents: Int32Array;
  letEffects: Uint32Array;
}

interface StoredTextTable {
  readonly collect: (id: number, tree: number) => void;
  readonly collectExtra: (tree: number, onTarget: (targetId: number) => void) => number;
}

export interface CachedFactsImage {
  readonly definitionCount: number;
  readonly words: number;
  readonly local: Uint32Array;
  readonly rows: Uint32Array;
  readonly effects: Uint32Array;
  readonly letStarts: Int32Array;
  readonly letEffects: Uint32Array;
  readonly shownExcept: Uint8Array | null;
  readonly hasTlcEval: boolean;
  readonly hasEffectful: boolean;
}

class DefinitionIdMap implements ReadonlyMap<Definition, number> {
  readonly #own = new Map<Definition, number>();
  readonly #prefix: Definition[] = [];
  readonly #suffix: Definition[] = [];
  #lazyGroup: LazyBodies | undefined = undefined;
  #lazyDefs: readonly Definition[] | undefined = undefined;
  #lazyMeta: LazyDefinitionList | undefined = undefined;
  #lazyBase = -1;
  #lazyLen = 0;
  #lazyTreeToId: Int32Array | undefined = undefined;
  #lazyIdToPos: Int32Array | undefined = undefined;
  #lazyPosToId: Int32Array | undefined = undefined;
  #lazyExtraIds: number[] | undefined = undefined;
  #ownHasLazy = false;
  #totalLen = 0;
  #definitionsView: Definition[] | undefined = undefined;

  getDefinitions(): Definition[] {
    if (this.#definitionsView !== undefined) return this.#definitionsView;
    const lazyDefs = this.#lazyDefs;
    if (lazyDefs === undefined) {
      this.#definitionsView = this.#prefix;
      return this.#prefix;
    }
    const prefix = this.#prefix;
    const suffix = this.#suffix;
    const base = this.#lazyBase;
    const end = base + this.#lazyLen;
    const idToPos = this.#lazyIdToPos;
    const getLazyDef = getLazyArrayGetter(lazyDefs);
    this.#definitionsView = createLazyArrayProxy(this.#totalLen, (index) => {
      if (index < base) return prefix[index];
      if (index < end) {
        const offset = index - base;
        const pos = idToPos !== undefined ? idToPos[offset] : offset;
        return getLazyDef !== undefined ? getLazyDef(pos) : lazyDefs[pos];
      }
      return suffix[index - end];
    });
    return this.#definitionsView;
  }

  getLazyGroup(): LazyBodies | undefined {
    return this.#lazyGroup;
  }

  getLazyBase(): number {
    return this.#lazyBase;
  }

  getLazyLen(): number {
    return this.#lazyLen;
  }

  getLazyExtraIds(): readonly number[] | undefined {
    return this.#lazyExtraIds;
  }

  getLazyIdAtPos(group: LazyBodies, pos: number): number {
    if (this.#lazyGroup !== group || this.#lazyDefs === undefined) return -1;
    const posToId = this.#lazyPosToId;
    if (posToId !== undefined) return pos >= 0 && pos < posToId.length ? posToId[pos] : -1;
    return pos >= 0 && pos < this.#lazyLen ? this.#lazyBase + pos : -1;
  }

  getLazyTreeAtId(id: number): number {
    const offset = id - this.#lazyBase;
    const pos = this.#lazyIdToPos !== undefined ? this.#lazyIdToPos[offset] : offset;
    const map = this.#lazyMeta?.map;
    return map === undefined ? pos : map[pos];
  }

  getLazyTreeToId(): Int32Array | undefined {
    return this.#lazyTreeToId;
  }

  canAddLazyLayer(): boolean {
    return this.#lazyGroup === undefined && !this.#ownHasLazy;
  }

  addLazyLayer(
    meta: LazyDefinitionList,
    defs: readonly Definition[],
    deleted: ReadonlySet<string> | undefined,
  ): boolean {
    if (!this.canAddLazyLayer()) return false;
    let deletedIndices: Set<number> | undefined;
    if (deleted !== undefined && deleted.size > 0) {
      const table = getDefinitionNameTable(defs);
      if (table.uniqueCount !== defs.length) return false;
      deletedIndices = new Set<number>();
      for (const name of deleted) {
        const idx = table.getIndex(name);
        if (idx !== -1) deletedIndices.add(idx);
      }
    }
    const base = this.#totalLen;
    if (meta.map === undefined && (deletedIndices === undefined || deletedIndices.size === 0)) {
      this.#lazyGroup = meta.lazyBodies;
      this.#lazyDefs = defs;
      this.#lazyMeta = meta;
      this.#lazyBase = base;
      this.#lazyLen = defs.length;
      this.#totalLen += defs.length;
      return true;
    }
    const totalDefs = defs.length;
    const maxKept = totalDefs - (deletedIndices?.size ?? 0);
    const idToPos = new Int32Array(maxKept);
    const treeToId = new Int32Array(meta.treeCount).fill(-1);
    const posToId = new Int32Array(totalDefs).fill(-1);
    const map = meta.map;
    const extraDefs = meta.extraDefs;
    const extraIds: number[] = [];
    let kept = 0;
    for (let pos = 0; pos < totalDefs; pos++) {
      if (deletedIndices !== undefined && deletedIndices.has(pos)) continue;
      const m = map === undefined ? pos : map[pos];
      if (m >= 0) {
        const id = base + kept;
        idToPos[kept++] = pos;
        posToId[pos] = id;
        treeToId[m] = id;
      } else {
        const extraDef = extraDefs[-m - 1];
        if (this.#own.has(extraDef)) continue;
        const id = base + kept;
        idToPos[kept++] = pos;
        posToId[pos] = id;
        this.#own.set(extraDef, id);
        extraIds.push(id);
      }
    }
    this.#lazyGroup = meta.lazyBodies;
    this.#lazyDefs = defs;
    this.#lazyMeta = meta;
    this.#lazyBase = base;
    this.#lazyLen = kept;
    this.#lazyTreeToId = treeToId;
    this.#lazyIdToPos = idToPos;
    this.#lazyPosToId = posToId;
    this.#lazyExtraIds = extraIds;
    this.#totalLen += kept;
    return true;
  }

  add(definition: Definition): void {
    const group = getLazyBodiesGroup(definition);
    if (this.#lazyDefs === undefined && group !== undefined) {
      const tree = getLazyBodiesTree(definition, group);
      if (
        this.#lazyGroup === undefined &&
        tree === 0 &&
        (!this.#ownHasLazy || !this.#own.has(definition))
      ) {
        this.#lazyGroup = group;
        this.#lazyBase = this.#totalLen;
        this.#lazyLen = 1;
        this.#prefix.push(definition);
        this.#totalLen++;
        return;
      }
      if (
        this.#lazyGroup === group &&
        tree === this.#lazyLen &&
        (!this.#ownHasLazy || !this.#own.has(definition))
      ) {
        this.#lazyLen++;
        this.#prefix.push(definition);
        this.#totalLen++;
        return;
      }
    }
    if (!this.has(definition)) {
      if (group !== undefined) this.#ownHasLazy = true;
      this.#own.set(definition, this.#totalLen);
      if (this.#lazyDefs === undefined) this.#prefix.push(definition);
      else this.#suffix.push(definition);
      this.#totalLen++;
    }
  }

  get size(): number {
    return this.#totalLen;
  }

  get(definition: Definition): number | undefined {
    const group = this.#lazyGroup;
    if (group !== undefined) {
      const tree = getLazyBodiesTree(definition, group);
      if (tree >= 0) {
        const treeToId = this.#lazyTreeToId;
        if (treeToId !== undefined) {
          if (tree < treeToId.length) {
            const id = treeToId[tree];
            if (id !== -1) return id;
          }
        } else if (tree < this.#lazyLen) {
          if (this.#lazyDefs !== undefined) return this.#lazyBase + tree;
          const id = this.#lazyBase + tree;
          if (this.#prefix[id] === definition) return id;
        }
      }
    }
    return this.#own.get(definition);
  }

  has(definition: Definition): boolean {
    const group = this.#lazyGroup;
    if (group !== undefined) {
      const tree = getLazyBodiesTree(definition, group);
      if (tree >= 0) {
        const treeToId = this.#lazyTreeToId;
        if (treeToId !== undefined) {
          if (tree < treeToId.length && treeToId[tree] !== -1) return true;
        } else if (tree < this.#lazyLen) {
          if (this.#lazyDefs !== undefined) return true;
          if (this.#prefix[this.#lazyBase + tree] === definition) return true;
        }
      }
    }
    return this.#own.has(definition);
  }

  *keys(): MapIterator<Definition> {
    const defs = this.getDefinitions();
    for (let i = 0; i < defs.length; i++) yield defs[i];
  }

  *values(): MapIterator<number> {
    const len = this.#totalLen;
    for (let i = 0; i < len; i++) yield i;
  }

  *entries(): MapIterator<[Definition, number]> {
    const defs = this.getDefinitions();
    for (let i = 0; i < defs.length; i++) yield [defs[i], i];
  }

  [Symbol.iterator](): MapIterator<[Definition, number]> {
    return this.entries();
  }

  forEach(
    callback: (value: number, key: Definition, map: ReadonlyMap<Definition, number>) => void,
    thisArg?: unknown,
  ): void {
    const defs = this.getDefinitions();
    for (let i = 0; i < defs.length; i++) callback.call(thisArg, i, defs[i], this);
  }
}

interface FactsPrefixFinalState {
  readonly rows: Uint32Array;
  readonly effects: Uint32Array;
  readonly closedShown: Uint32Array;
  readonly letEffects: Uint32Array;
  readonly letOffsets: Int32Array;
  readonly extRows: Uint32Array;
  readonly extEffects: Uint32Array;
  readonly extClosedShown: Uint32Array;
  readonly extZeroArity: Uint8Array;
  readonly nzLevels: Int32Array;
  readonly nzStartup: Int32Array;
  readonly nzClosedShown: Int32Array;
  readonly nzEffects: Int32Array;
  readonly nzPurity: Int32Array;
  readonly nzReads: Int32Array;
  shownExcept: Uint8Array | null;
  extShownExcept: Uint8Array | null;
  nzShownExcept: Int32Array | null;
}

export const getBuiltinKey = (key: string, builtin: Builtin) =>
  `${key}:${builtin.name}:${builtin.arity}:${builtin.isStateLevel ? 1 : 0}:${builtin.isActionLevel ? 1 : 0}:${builtin.isLevelConstant ? 1 : 0}:${builtin.isReplacedBodyAnalyzed ? 1 : 0}`;

interface FactsPrefixSnapshot {
  readonly prefixTreeCount: number;
  readonly words: number;
  readonly allExceptReady: boolean;
  readonly local: Uint32Array;
  readonly localImpurity: Uint32Array;
  readonly edgeCounts: Int32Array;
  readonly letCounts: Int32Array;
  readonly letStartOffsets: Int32Array;
  readonly callees: Int32Array;
  readonly edgeFlags: Uint8Array;
  readonly owners: Int32Array;
  readonly letParents: Int32Array;
  readonly letEffects: Uint32Array;
  readonly extNames: readonly string[];
  readonly extIsProgramCode: Uint8Array;
  readonly relExtraCallerTrees: Int32Array;
  readonly extraTargetSlots: Int32Array;
  readonly extraTargetNames: readonly string[];
  finalState?: FactsPrefixFinalState;
}

const MAX_FACTS_PREFIX_CACHE = 16;
const factsPrefixCache = new Map<string, FactsPrefixSnapshot>();

interface PackStaticMeta {
  readonly allQualified: boolean;
  readonly calleeNameSet: ReadonlySet<string>;
  readonly suffixes: readonly string[];
}

const packStaticMetaCache = new WeakMap<PackedPreparedFacts, PackStaticMeta>();

const getPackStaticMeta = (pack: PackedPreparedFacts): PackStaticMeta => {
  const existing = packStaticMetaCache.get(pack);
  if (existing !== undefined) return existing;
  const calleeNameSet = new Set<string>();
  const suffixSet = new Set<string>();
  let allQualified = true;
  const names = pack.calleeNames;
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    calleeNameSet.add(name);
    const at = name.lastIndexOf("@");
    if (at <= 0) {
      allQualified = false;
    } else {
      suffixSet.add(name.slice(at));
    }
  }
  const meta: PackStaticMeta = {
    allQualified,
    calleeNameSet,
    suffixes: [...suffixSet],
  };
  packStaticMetaCache.set(pack, meta);
  return meta;
};

interface PackClusterRangeSpec {
  readonly offset: number;
  readonly length: number;
}

interface PackClusterSnapshot {
  readonly packs: readonly PackedPreparedFacts[];
  readonly words: number;
  readonly clusterDefs: readonly Definition[];
  readonly rangeSpecs: readonly PackClusterRangeSpec[];
  readonly clusterLocal: Uint32Array;
  readonly clusterLocalImpurity: Uint32Array;
  readonly allExceptReady: boolean;
  readonly extNames: readonly string[];
  readonly extZeroArity: Uint8Array;
  readonly extHasSubstEdge: Uint8Array;
  readonly extExtraNames: readonly string[];
  readonly hookMaskWords: number;
  readonly hookMaskPlain: Uint32Array;
  readonly hookMaskLevels: Uint32Array;
  readonly hookMaskStartup: Uint32Array;
  readonly hookMaskPurity: Uint32Array;
  readonly hookMaskShownWords: number;
  readonly hookMaskShown: Uint32Array;
  readonly intRows: Uint32Array;
  readonly intEffects: Uint32Array;
  readonly intClosedShown: Uint32Array;
  readonly intNzReads: Int32Array;
  readonly intNzLevels: Int32Array;
  readonly intNzStartup: Int32Array;
  readonly intNzClosedShown: Int32Array;
  readonly intNzEffects: Int32Array;
  readonly intNzPurity: Int32Array;
  readonly finalRows: Uint32Array;
  readonly finalEffects: Uint32Array;
  readonly finalClosedShown: Uint32Array;
  readonly finalLetEffects: Uint32Array;
  readonly finalLetOffsets: Int32Array;
  readonly finalExtRows: Uint32Array;
  readonly finalExtEffects: Uint32Array;
  readonly finalExtClosedShown: Uint32Array;
  readonly nzReads: Int32Array;
  readonly nzLevels: Int32Array;
  readonly nzStartup: Int32Array;
  readonly nzClosedShown: Int32Array;
  readonly nzEffects: Int32Array;
  readonly nzPurity: Int32Array;
  intShownExcept: Uint8Array | null;
  intNzShownExcept: Int32Array | null;
  finalShownExcept: Uint8Array | null;
  finalExtShownExcept: Uint8Array | null;
  finalExtExtraShownExcept: Uint8Array | null;
  nzShownExcept: Int32Array | null;
}

const MAX_PACK_CLUSTER_PER_PACK = 16;
const packClusterCache = new WeakMap<PackedPreparedFacts, Map<string, PackClusterSnapshot>>();

const getPackClusterSnapshot = (
  firstPack: PackedPreparedFacts,
  key: string,
): PackClusterSnapshot | undefined => {
  const map = packClusterCache.get(firstPack);
  if (map === undefined) return undefined;
  const hit = map.get(key);
  if (hit !== undefined) {
    map.delete(key);
    map.set(key, hit);
  }
  return hit;
};

const savePackClusterSnapshot = (
  firstPack: PackedPreparedFacts,
  key: string,
  snap: PackClusterSnapshot,
) => {
  let map = packClusterCache.get(firstPack);
  if (map === undefined) {
    map = new Map();
    packClusterCache.set(firstPack, map);
  }
  if (map.size >= MAX_PACK_CLUSTER_PER_PACK) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, snap);
};

const getFactsPrefixSnapshot = (key: string): FactsPrefixSnapshot | undefined => {
  const hit = factsPrefixCache.get(key);
  if (hit !== undefined) {
    factsPrefixCache.delete(key);
    factsPrefixCache.set(key, hit);
  }
  return hit;
};

const saveFactsPrefixSnapshot = (key: string, snapshot: FactsPrefixSnapshot) => {
  if (factsPrefixCache.size >= MAX_FACTS_PREFIX_CACHE) {
    const oldest = factsPrefixCache.keys().next().value;
    if (oldest !== undefined) factsPrefixCache.delete(oldest);
  }
  factsPrefixCache.set(key, snapshot);
};

const packTableStaticCache = new WeakMap<
  PreparedFactsTable,
  {
    readonly words: number;
    readonly eligible: boolean;
    readonly allSuffixes: Set<string>;
    readonly allCalleeNames: Set<string>;
  }
>();

export const createDefinitionFacts = (
  environment: DefinitionNames,
  assumptions: Expression[],
  prepared?: PreparedFactsTable | ReadonlyMap<Definition, PreparedFacts>,
  letOwners: readonly LetOwners[] = [],
  shared?: LocalFacts,
  onLocalFacts?: (local: LocalFacts) => void,
  cachedFacts?: CachedFactsImage,
  onCachedFacts?: (facts: CachedFactsImage) => void,
): DefinitionFacts => {
  const ids = new DefinitionIdMap();
  const envDefs = environment.definitions as Map<string, Definition> & {
    readonly own?: ReadonlyMap<string, Definition>;
    readonly layers?: readonly {
      readonly suffix: string;
      readonly definitions: readonly Definition[];
      readonly deleted: ReadonlySet<string> | undefined;
    }[];
    forEachValue?: (visit: (definition: Definition) => void) => void;
    forEachOwnAndLayers?: (
      visitDef: (definition: Definition) => void,
      visitLayer: (
        definitions: readonly Definition[],
        deleted: ReadonlySet<string> | undefined,
      ) => void,
    ) => void;
  };
  if (envDefs.forEachOwnAndLayers !== undefined) {
    envDefs.forEachOwnAndLayers(
      (definition) => {
        ids.add(definition);
      },
      (layerDefs, deleted) => {
        const meta = getLazyDefinitionList(layerDefs);
        if (meta !== undefined && ids.addLazyLayer(meta, layerDefs, deleted)) {
          return;
        }
        if (deleted === undefined || deleted.size === 0) {
          for (let j = 0; j < layerDefs.length; j++) ids.add(layerDefs[j]);
        } else {
          for (let j = 0; j < layerDefs.length; j++) {
            const def = layerDefs[j];
            if (!deleted.has(def.name)) ids.add(def);
          }
        }
      },
    );
  } else if (envDefs.forEachValue !== undefined) {
    envDefs.forEachValue((definition) => {
      ids.add(definition);
    });
  } else {
    for (const definition of environment.definitions.values()) {
      ids.add(definition);
    }
  }
  for (const name of environment.replacedDefinitions.keys()) {
    if (environment.builtins.get(name)?.isReplacedBodyAnalyzed === true) {
      const replaced = environment.replacedDefinitions.get(name);
      if (replaced !== undefined) ids.add(replaced);
    }
  }
  const definitions = ids.getDefinitions();
  const getDef = getLazyArrayGetter(definitions) ?? ((index: number) => definitions[index]);
  const getLazyIdAtPos = (group: LazyBodies, pos: number) => ids.getLazyIdAtPos(group, pos);
  const lazyGroupRef = ids.getLazyGroup();
  const lazyBaseRef = ids.getLazyBase();
  const lazyEndRef = lazyBaseRef >= 0 ? lazyBaseRef + ids.getLazyLen() : -1;
  const words = 1 + ((environment.variables.length + 31) >>> 5);
  if (
    cachedFacts !== undefined &&
    cachedFacts.definitionCount === definitions.length &&
    cachedFacts.words === words
  ) {
    const cachedLocal = cachedFacts.local;
    const cachedRows = cachedFacts.rows;
    const cachedEffects = cachedFacts.effects;
    const cachedLetStarts = cachedFacts.letStarts;
    const cachedLetEffects = cachedFacts.letEffects;
    const cachedShown = cachedFacts.shownExcept;
    const preparedLets: ((Definition | undefined)[] | undefined)[] = [];
    const getPreparedLetNumber = (definition: Definition) => {
      const owner = letOwners.find((noted) => noted.has(definition))?.get(definition);
      const id = owner === undefined ? undefined : ids.get(owner);
      if (owner === undefined || id === undefined || cachedLetStarts[id] === -1) return undefined;
      const position = (preparedLets[id] ??= collectLetDefinitions(
        owner,
        environment,
        words,
      )).indexOf(definition);
      return position === -1 ? undefined : cachedLetStarts[id] + position;
    };
    const getLetEffects = (definition: Definition) => {
      if (ids.has(definition)) return undefined;
      const number = getPreparedLetNumber(definition);
      return number === undefined ? undefined : cachedLetEffects[number];
    };
    const getShownExcept = (definition: Definition): boolean | undefined => {
      if (cachedShown === null) return undefined;
      const id = ids.get(definition);
      return id === undefined ? undefined : cachedShown[id] === 1;
    };
    const getFastStartupStatus = (id: number): 0 | 1 | 2 => {
      const flags = cachedRows[id * words];
      if ((flags & ABOVE_CONSTANT_BOUND) !== 0) return 0;
      if ((flags & EFFECT_MASK) !== 0) return 2;
      return cachedShown !== null && cachedShown[id] === 0 ? 1 : 2;
    };
    const varying = collectReachedBodies(definitions, assumptions, environment, {
      ids,
      effects: cachedEffects,
      rows: cachedRows,
      local: cachedLocal,
      words,
      lazyGroup: ids.getLazyGroup(),
      lazyBase: ids.getLazyBase(),
      lazyEnd: ids.getLazyBase() >= 0 ? ids.getLazyBase() + ids.getLazyLen() : -1,
      lazyExtraIds: ids.getLazyExtraIds(),
    });
    const hasEffectfulValue = varying.hasEffectfulValue;
    let replayed: Definition[] | undefined;
    return {
      ids,
      definitions,
      getLazyIdAtPos,
      rows: cachedRows,
      words,
      hasTlcEval: cachedFacts.hasTlcEval,
      hasEffectful: cachedFacts.hasEffectful,
      getShownExcept,
      isFastDeferrableStartup: (id) => getFastStartupStatus(id) !== 2,
      getFastStartupStatus,
      getLetEffects,
      getReplayedDefinitions: () => {
        if (replayed === undefined) {
          replayed = [];
          for (let id = 0; id < definitions.length; id++) {
            if ((cachedRows[id * words] & EFFECT_FLAGS.replayed) !== 0) {
              replayed.push(definitions[id]);
            }
          }
        }
        return replayed;
      },
      isVaryingBody: (body) =>
        varying.bodies.has(body) ||
        (hasEffectfulValue && varying.getWalked().parameterBodies.has(body)),
      isStreamedBody: (body) => varying.getWalked().streamedBodies.has(body),
    };
  }
  const local = new Uint32Array(definitions.length * words);
  const localImpurity = new Uint32Array(definitions.length);
  const lets: LetColumns = {
    numbers: new Map(),
    parents: shared === undefined ? [] : Array.from(shared.letParents),
    effects: shared === undefined ? [] : Array.from(shared.letEffects),
  };
  const letStarts = shared?.letStarts ?? new Int32Array(definitions.length).fill(-1);
  const extraReplaced: Definition[] = [];
  const extraIds = new Map<Definition, number>();
  if (shared === undefined) {
    for (const replaced of environment.replacedDefinitions.values()) {
      if (!ids.has(replaced) && !extraIds.has(replaced)) {
        extraIds.set(replaced, definitions.length + extraReplaced.length);
        extraReplaced.push(replaced);
      }
    }
  }
  const extraCallers: number[] = [];
  const extraTargets: number[] = [];
  const preparedTable = prepared !== undefined && "packs" in prepared ? prepared : undefined;
  const preparedMap = prepared !== undefined && !("packs" in prepared) ? prepared : undefined;
  const resolvedPacks: ResolvedPack[] = [];
  let packClusterKey: string | undefined;
  let packClusterSnap: PackClusterSnapshot | undefined;
  let packClusterIds: Int32Array | undefined;
  let packClusterExtIds: Int32Array | undefined;
  let packClusterExtExtraIds: Int32Array | undefined;
  let packClusterRanges: {
    readonly start: number;
    readonly end: number;
    readonly offset: number;
  }[] = [];
  const hasAcceptedLazyBodies =
    lazyGroupRef?.stored?.accepted !== undefined && lazyBaseRef >= 0 && lazyEndRef > lazyBaseRef;
  const getClusterEntry = (id: number) => {
    if (
      hasAcceptedLazyBodies &&
      id >= lazyBaseRef &&
      id < lazyEndRef &&
      ids.getLazyTreeAtId(id) >= 0
    ) {
      return undefined;
    }
    const definition = getDef(id);
    const entry = preparedTable?.entries.get(definition);
    return entry === undefined ||
      (definition.kind === "Operator" &&
        (isPureConstantLazyDefinition(definition) ||
          getLazyStoredBody(definition)?.stored.accepted !== undefined))
      ? undefined
      : entry;
  };
  let packFastFpActive = false;
  let packFastFpSkippedLets = false;
  let recordingPackCluster = false;
  let savedPackClusterSnap: PackClusterSnapshot | undefined;
  let savedPackClusterIds: Int32Array | undefined;
  let savedPackClusterExtIds: Int32Array | undefined;
  let savedPackClusterExtExtraIds: Int32Array | undefined;
  if (
    shared === undefined &&
    preparedTable !== undefined &&
    preparedTable.packs.length > 0 &&
    onLocalFacts === undefined &&
    onCachedFacts === undefined &&
    envDefs.own !== undefined &&
    envDefs.layers !== undefined
  ) {
    const packs = preparedTable.packs;
    let cachedStatic = packTableStaticCache.get(preparedTable);
    if (cachedStatic === undefined || cachedStatic.words !== words) {
      let ok = true;
      const suffixes = new Set<string>();
      const calleeNames = new Set<string>();
      for (let pi = 0; pi < packs.length; pi++) {
        const pk = packs[pi];
        if (pk.words !== words) {
          ok = false;
          break;
        }
        const meta = getPackStaticMeta(pk);
        if (!meta.allQualified) {
          ok = false;
          break;
        }
        for (let si = 0; si < meta.suffixes.length; si++) suffixes.add(meta.suffixes[si]);
        for (const cn of meta.calleeNameSet) calleeNames.add(cn);
      }
      cachedStatic = {
        words,
        eligible: ok,
        allSuffixes: suffixes,
        allCalleeNames: calleeNames,
      };
      packTableStaticCache.set(preparedTable, cachedStatic);
    }
    let eligible = cachedStatic.eligible;
    const allSuffixes = cachedStatic.allSuffixes;
    const allCalleeNames = cachedStatic.allCalleeNames;
    if (eligible) {
      const entriesMap = preparedTable.entries;
      for (const [k, v] of envDefs.own) {
        if (entriesMap.has(v)) continue;
        const at = k.lastIndexOf("@");
        if (at > 0 && allSuffixes.has(k.slice(at))) {
          eligible = false;
          break;
        }
      }
    }
    if (eligible) {
      const layers = envDefs.layers;
      for (let li = 0; li < layers.length; li++) {
        const layer = layers[li];
        if (
          allSuffixes.has(layer.suffix) &&
          layer.deleted !== undefined &&
          layer.deleted.size > 0
        ) {
          eligible = false;
          break;
        }
      }
    }
    if (eligible) {
      const subParts: string[] = [];
      for (const [k, v] of environment.substitutions) {
        if (allCalleeNames.has(k)) {
          const isConst = environment.constants.has(k) ? 1 : 0;
          subParts.push(`S:${k}\x01${v}\x01${isConst}`);
        }
      }
      for (const k of environment.constants.keys()) {
        if (allCalleeNames.has(k) && !environment.substitutions.has(k)) {
          subParts.push(`C:${k}`);
        }
      }
      for (const rk of environment.replacedDefinitions.keys()) {
        if (allCalleeNames.has(rk)) {
          const isAnalyzed = environment.builtins.get(rk)?.isReplacedBodyAnalyzed === true ? 1 : 0;
          subParts.push(`R:${rk}\x01${isAnalyzed}`);
        }
      }
      subParts.sort();
      packClusterKey = `${packs.length}\0${words}\0${environment.variables.join(",")}\0${environment.substitutions.size > 0 ? 1 : 0}\0${subParts.join("\x02")}`;
      const cand = getPackClusterSnapshot(packs[0], packClusterKey);
      if (
        cand !== undefined &&
        cand.packs.length === packs.length &&
        cand.words === words &&
        cand.packs.every((pk, idx) => pk === packs[idx]) &&
        cand.finalShownExcept !== null &&
        cand.finalExtShownExcept !== null &&
        cand.finalExtExtraShownExcept !== null
      ) {
        const cDefs = cand.clusterDefs;
        const specs = cand.rangeSpecs;
        const ranges: { readonly start: number; readonly end: number; readonly offset: number }[] =
          [];
        let matched = true;
        for (let ri = 0; ri < specs.length; ri++) {
          const spec = specs[ri];
          const firstDef = cDefs[spec.offset];
          const startId = ids.get(firstDef);
          if (startId === undefined || startId + spec.length > definitions.length) {
            matched = false;
            break;
          }
          for (let j = 0; j < spec.length; j++) {
            if (getDef(startId + j) !== cDefs[spec.offset + j]) {
              matched = false;
              break;
            }
          }
          if (!matched) break;
          ranges.push({ start: startId, end: startId + spec.length, offset: spec.offset });
        }
        if (matched) {
          ranges.sort((a, b) => a.start - b.start);
          let rangeIndex = 0;
          for (let id = 0; id < definitions.length; id++) {
            if (rangeIndex < ranges.length && id === ranges[rangeIndex].start) {
              id = ranges[rangeIndex++].end - 1;
            } else if (getClusterEntry(id) !== undefined) {
              matched = false;
              break;
            }
          }
          const extCount = cand.extNames.length;
          const resolvedExt = new Int32Array(extCount);
          const hasSubs = environment.substitutions.size > 0;
          for (let ei = 0; ei < extCount; ei++) {
            const name = cand.extNames[ei];
            const target = hasSubs ? (environment.substitutions.get(name) ?? name) : name;
            const callee = getAnalyzedDefinition(environment, target);
            const targetId = callee === undefined ? undefined : ids.get(callee);
            if (callee === undefined || targetId === undefined) {
              matched = false;
              break;
            }
            const isZero = callee.kind === "Operator" && callee.params.length === 0 ? 1 : 0;
            if (isZero !== cand.extZeroArity[ei]) {
              matched = false;
              break;
            }
            resolvedExt[ei] = targetId;
          }
          const extExtraCount = cand.extExtraNames.length;
          const resolvedExtExtra = new Int32Array(extExtraCount);
          if (matched && extExtraCount > 0) {
            for (let ei = 0; ei < extExtraCount; ei++) {
              const name = cand.extExtraNames[ei];
              const target = hasSubs ? (environment.substitutions.get(name) ?? name) : name;
              const replaced = environment.replacedDefinitions.get(target);
              const extraId = replaced === undefined ? undefined : extraIds.get(replaced);
              if (extraId === undefined) {
                matched = false;
                break;
              }
              resolvedExtExtra[ei] = extraId;
            }
          }
          if (matched) {
            const cIds = new Int32Array(cDefs.length);
            for (let ri = 0; ri < ranges.length; ri++) {
              const r = ranges[ri];
              const len = r.end - r.start;
              for (let j = 0; j < len; j++) cIds[r.offset + j] = r.start + j;
            }
            packClusterSnap = cand;
            packClusterIds = cIds;
            packClusterExtIds = resolvedExt;
            packClusterExtExtraIds = resolvedExtExtra;
            packClusterRanges = ranges;
            packFastFpActive = true;
          }
        }
      }
      if (!packFastFpActive) {
        recordingPackCluster = true;
      }
    }
  }
  const ensureResolvedPacks = () => {
    if (resolvedPacks.length > 0 || shared !== undefined || preparedTable === undefined) return;
    const hasExtraReplaced = extraReplaced.length > 0;
    for (let packIndex = 0; packIndex < preparedTable.packs.length; packIndex++) {
      resolvedPacks.push(
        resolvePreparedPack(
          preparedTable.packs[packIndex],
          environment,
          ids,
          extraIds,
          hasExtraReplaced,
        ),
      );
    }
  };
  if (
    !packFastFpActive &&
    shared === undefined &&
    preparedTable !== undefined &&
    preparedTable.packs.length > 0
  ) {
    ensureResolvedPacks();
  }
  let getStoredTableForExtra: ((stored: LazyStoredCode) => StoredTextTable) | undefined;
  let savedFactsSnap: FactsPrefixSnapshot | undefined;
  let savedFactsTreeIds: Int32Array | undefined;
  let savedFactsExtIds: Int32Array | undefined;
  let fastFixedPointSnap: FactsPrefixSnapshot | undefined;
  let fastFixedPointTreeIds: Int32Array | undefined;
  let fastFixedPointResolvedExt: Int32Array | undefined;
  let fastFixedPointActive = false;
  let fastFixedPointSkippedLets = false;
  let fastFixedPointRanges: {
    readonly start: number;
    readonly end: number;
    readonly offset: number;
  }[] = [];
  const collectLocalEdges = (forceFullReplay = false) => {
    const letFirsts = new Int32Array(definitions.length);
    const edgeStarts = new Int32Array(definitions.length + 1);
    let edgeCapacity = Math.max(256, definitions.length * 4);
    let calleesBuf = new Int32Array(edgeCapacity);
    let edgeFlagsBuf = new Uint8Array(edgeCapacity);
    let ownersBuf = new Int32Array(edgeCapacity);
    let edgeCount = 0;
    const inlineSeenStamp = new Int32Array(definitions.length).fill(-1);
    const growEdges = () => {
      edgeCapacity *= 2;
      const nextCallees = new Int32Array(edgeCapacity);
      nextCallees.set(calleesBuf);
      calleesBuf = nextCallees;
      const nextFlags = new Uint8Array(edgeCapacity);
      nextFlags.set(edgeFlagsBuf);
      edgeFlagsBuf = nextFlags;
      const nextOwners = new Int32Array(edgeCapacity);
      nextOwners.set(ownersBuf);
      ownersBuf = nextOwners;
    };
    const pushEdge = (calleeId: number, flags: number, edgeOwner: number) => {
      if (edgeCount === edgeCapacity) growEdges();
      calleesBuf[edgeCount] = calleeId;
      edgeFlagsBuf[edgeCount] = flags;
      ownersBuf[edgeCount] = edgeOwner;
      edgeCount++;
    };
    const addEdge = (callee: Definition, flags: number, owner: number) => {
      pushEdge(ids.get(callee) ?? -1, flags, owner);
    };
    const hasExtraReplaced = extraReplaced.length > 0;
    const preparedEntries = preparedTable?.entries;
    const preparedPacks = preparedTable?.packs;
    const hasPreparedMap = preparedMap !== undefined && preparedMap.size > 0;
    const hasSubstitutions = environment.substitutions.size > 0;
    const hasConstants = environment.constants.size > 0;
    const hasVariables = environment.variableIndex.size > 0;
    const hasOriginalNames = environment.originalNames.size > 0;
    const hasTheorems = environment.theorems.size > 0;
    let storedTables: Map<LazyStoredCode, StoredTextTable> | undefined;
    let lastStored: LazyStoredCode | undefined;
    let lastTable: StoredTextTable | undefined;
    let localTextIds = new Int32Array(256);
    const getStoredTextTable = (
      stored: LazyStoredCode,
      skipEagerPreFill = false,
    ): StoredTextTable => {
      if (stored === lastStored && lastTable !== undefined) return lastTable;
      storedTables ??= new Map();
      const existing = storedTables.get(stored);
      if (existing !== undefined) {
        lastStored = stored;
        lastTable = existing;
        return existing;
      }
      const code = stored.code;
      const kinds = code.kinds;
      const names = code.names;
      const firsts = code.firsts;
      const counts = code.counts;
      const operands = code.operands;
      const texts = code.texts;
      const textCount = texts.length;
      const accepted = stored.accepted;
      const textMeta = new Uint8Array(textCount);
      const calleeIds = new Int32Array(textCount);
      const calleeFlagsIdent = new Uint8Array(textCount);
      const calleeFlagsApply = new Uint8Array(textCount);
      const rowFlagsIdent = new Uint32Array(textCount);
      const rowFlagsApply = new Uint32Array(textCount);
      const effectFlags = new Uint32Array(textCount);
      const isTlcGet = new Uint8Array(textCount);
      const varIndex = new Int32Array(textCount);
      const localRefCounts = new Uint16Array(textCount);
      const resolve = (textId: number) => {
        let meta = 1;
        calleeIds[textId] = -1;
        varIndex[textId] = -1;
        const rawName = texts[textId];
        if (
          hasVariables &&
          environment.variableIndex.has(
            hasOriginalNames ? (environment.originalNames.get(rawName) ?? rawName) : rawName,
          )
        ) {
          meta |= 2;
        }
        const isOwn =
          accepted !== undefined &&
          (accepted.ownTextIds !== undefined
            ? accepted.ownTextIds[textId] === 1 ||
              (accepted.extraOwn !== undefined &&
                accepted.extraOwn.size > 0 &&
                accepted.extraOwn.has(rawName))
            : accepted.own.has(rawName));
        const name =
          accepted === undefined
            ? rawName
            : isOwn
              ? accepted.getKey(rawName)
              : (accepted.imported.get(rawName)?.key ?? rawName);
        const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
        const builtin = environment.builtins.get(target);
        let def = environment.definitions.get(target);
        if (def === undefined && builtin?.isReplacedBodyAnalyzed === true) {
          def = environment.replacedDefinitions.get(target);
        }
        const isOverridden = hasConstants && environment.constants.has(name);
        const vIndex = hasVariables ? environment.variableIndex.get(name) : undefined;
        let rowIdent = 0;
        let rowApply = 0;
        if (
          vIndex !== undefined ||
          builtin?.isStateLevel ||
          (hasVariables && def !== undefined && environment.variableIndex.has(def.name))
        ) {
          rowApply |= NONCONSTANT | ABOVE_CONSTANT_BOUND;
          rowIdent |=
            builtin !== undefined && builtin.arity > 0
              ? NONCONSTANT
              : NONCONSTANT | ABOVE_CONSTANT_BOUND;
        }
        if (vIndex !== undefined) {
          rowIdent |= VARIABLE_LEVEL_FLAGS;
          rowApply |= VARIABLE_LEVEL_FLAGS;
          if (!isOverridden) varIndex[textId] = vIndex;
        }
        if (def !== undefined) {
          calleeIds[textId] = ids.get(def) ?? -1;
          const isTheorem = hasTheorems && environment.theorems.has(target);
          const baseFlags =
            (isOverridden ? OVERRIDDEN_EDGE : 0) |
            LEVEL_EDGE |
            (target !== name ? SUBSTITUTE_EDGE : 0);
          calleeFlagsApply[textId] = baseFlags | (isTheorem ? 0 : BOUND_EDGE);
          calleeFlagsIdent[textId] =
            baseFlags |
            (isTheorem || (def.kind === "Operator" && def.params.length > 0) ? 0 : BOUND_EDGE);
        } else {
          if (hasExtraReplaced) {
            const replaced = environment.replacedDefinitions.get(target);
            const extraId = replaced === undefined ? undefined : extraIds.get(replaced);
            if (extraId !== undefined) calleeIds[textId] = -extraId - 2;
          }
          const builtinName = builtin?.name ?? target;
          const firstChar = builtinName.charCodeAt(0);
          const isPotentialSpecial =
            (firstChar >= 65 && firstChar <= 90) || firstChar === 92 || firstChar === 110;
          const isImpure =
            builtin?.isStateLevel === true ||
            (isPotentialSpecial && IMPURE_BUILTINS.has(builtinName));
          let effects = 0;
          if (isImpure) {
            if (builtinName === "TLCGet") {
              effects |= IMPURE;
              isTlcGet[textId] = 1;
            } else {
              const isPrint = builtinName === "Print" || builtinName === "PrintT";
              effects |=
                IMPURE |
                (builtinName === "Assert"
                  ? 0
                  : isPrint
                    ? REPEATED_EFFECT
                    : REPEATED_EFFECT | NON_PRINT_EFFECT) |
                (builtinName === "Trace" ? TRACE_READ : 0);
            }
          }
          let isRandom = false;
          if (isPotentialSpecial) {
            if (STREAMED_BUILTINS.has(builtinName)) effects |= STREAMED;
            isRandom = builtin !== undefined && RANDOM_BUILTINS.has(builtin.name);
            if (isRandom) effects |= RANDOM;
            if (builtinName === "TLCEval") effects |= TLC_EVAL;
          }
          if (!isOverridden && (isImpure || isRandom)) {
            rowIdent |= READS_IMPURE;
            rowApply |= READS_IMPURE;
          }
          if (
            !isOverridden &&
            vIndex === undefined &&
            builtin?.isStateLevel &&
            !builtin.isLevelConstant
          ) {
            const lvl = builtin.isActionLevel ? ACTION_LEVEL_FLAGS : VARIABLE_LEVEL_FLAGS;
            rowIdent |= lvl;
            rowApply |= lvl;
          }
          effectFlags[textId] = effects;
        }
        rowFlagsIdent[textId] = rowIdent;
        rowFlagsApply[textId] = rowApply;
        if (
          rowIdent !== 0 ||
          rowApply !== 0 ||
          effectFlags[textId] !== 0 ||
          isTlcGet[textId] !== 0 ||
          varIndex[textId] >= 0
        ) {
          meta |= 4;
        }
        textMeta[textId] = meta;
      };
      const textIds = stored.code.textIds;
      const hasTextIdsMap = textIds !== undefined && textIds.size > 0;
      const keySuffix = accepted === undefined ? "" : accepted.getKey("");
      const isSimpleSuffix = accepted === undefined || accepted.getKey("x") === `x${keySuffix}`;
      const hasPreMarkedVars = hasTextIdsMap && isSimpleSuffix && !skipEagerPreFill;
      if (isSimpleSuffix && !skipEagerPreFill) {
        const suffixLength = keySuffix.length;
        if (hasTextIdsMap) {
          const special = new Uint8Array(textCount);
          const markSpecial = (key: string) => {
            const textId = textIds.get(key);
            if (textId !== undefined) special[textId] = 1;
            if (suffixLength > 0 && key.endsWith(keySuffix)) {
              const rawId = textIds.get(key.slice(0, -suffixLength));
              if (rawId !== undefined) special[rawId] = 1;
            }
          };
          for (const key of environment.builtins.keys()) markSpecial(key);
          if (hasVariables) {
            for (const key of environment.variableIndex.keys()) {
              markSpecial(key);
              const textId = textIds.get(key);
              if (textId !== undefined) textMeta[textId] |= 2;
            }
          }
          if (hasSubstitutions) {
            for (const key of environment.substitutions.keys()) markSpecial(key);
          }
          if (hasConstants) {
            for (const key of environment.constants.keys()) markSpecial(key);
          }
          if (hasTheorems) {
            for (const key of environment.theorems.keys()) markSpecial(key);
          }
          for (const key of environment.replacedDefinitions.keys()) markSpecial(key);
          if (hasOriginalNames) {
            for (const [key, original] of environment.originalNames) {
              markSpecial(key);
              const textId = textIds.get(key);
              if (textId !== undefined && hasVariables && environment.variableIndex.has(original)) {
                textMeta[textId] |= 2;
              }
            }
          }
          const ownNodes = stored.definitionNodes;
          const ownCount = ownNodes.length;
          const isDirectStored = stored === lazyGroupRef?.stored;
          if (isDirectStored) {
            const directTreeToId = ids.getLazyTreeToId();
            const directLen = ids.getLazyLen();
            for (let tree = 0; tree < ownCount; tree++) {
              const textId = names[ownNodes[tree]];
              if (special[textId] === 1 || (textMeta[textId] & 1) !== 0) continue;
              const calleeId =
                directTreeToId !== undefined
                  ? tree < directTreeToId.length
                    ? directTreeToId[tree]
                    : -1
                  : tree < directLen
                    ? lazyBaseRef + tree
                    : -1;
              if (calleeId < 0) continue;
              textMeta[textId] |= 1;
              calleeIds[textId] = calleeId;
              varIndex[textId] = -1;
              calleeFlagsApply[textId] = LEVEL_EDGE | BOUND_EDGE;
              calleeFlagsIdent[textId] =
                counts[ownNodes[tree]] > 1 ? LEVEL_EDGE : LEVEL_EDGE | BOUND_EDGE;
            }
          } else {
            const ownDefs = stored.definitions;
            const baseDefId = ownDefs.length > 0 ? (ids.get(ownDefs[0]) ?? -1) : -1;
            const defTotal = definitions.length;
            for (let tree = 0; tree < ownDefs.length; tree++) {
              const textId = names[ownNodes[tree]];
              if (special[textId] === 1 || (textMeta[textId] & 1) !== 0) continue;
              const def = ownDefs[tree];
              const seqId = baseDefId >= 0 ? baseDefId + tree : -1;
              const calleeId =
                seqId >= 0 && seqId < defTotal && getDef(seqId) === def ? seqId : ids.get(def);
              if (calleeId === undefined) continue;
              textMeta[textId] |= 1;
              calleeIds[textId] = calleeId;
              varIndex[textId] = -1;
              calleeFlagsApply[textId] = LEVEL_EDGE | BOUND_EDGE;
              calleeFlagsIdent[textId] =
                def.params.length > 0 ? LEVEL_EDGE : LEVEL_EDGE | BOUND_EDGE;
            }
          }
        } else {
          const specialNames = new Set<string>();
          const markSpecialName = (key: string) => {
            specialNames.add(key);
            if (suffixLength > 0 && key.endsWith(keySuffix)) {
              specialNames.add(key.slice(0, -suffixLength));
            }
          };
          for (const key of environment.builtins.keys()) markSpecialName(key);
          if (hasVariables) {
            for (const key of environment.variableIndex.keys()) markSpecialName(key);
          }
          if (hasSubstitutions) {
            for (const key of environment.substitutions.keys()) markSpecialName(key);
          }
          if (hasConstants) {
            for (const key of environment.constants.keys()) markSpecialName(key);
          }
          if (hasTheorems) {
            for (const key of environment.theorems.keys()) markSpecialName(key);
          }
          for (const key of environment.replacedDefinitions.keys()) markSpecialName(key);
          if (hasOriginalNames) {
            for (const key of environment.originalNames.keys()) markSpecialName(key);
          }
          const ownNodes = stored.definitionNodes;
          const ownCount = ownNodes.length;
          const isDirectStored = stored === lazyGroupRef?.stored;
          if (isDirectStored) {
            const directTreeToId = ids.getLazyTreeToId();
            const directLen = ids.getLazyLen();
            for (let tree = 0; tree < ownCount; tree++) {
              const textId = names[ownNodes[tree]];
              if ((textMeta[textId] & 1) !== 0) continue;
              if (specialNames.has(texts[textId])) continue;
              const calleeId =
                directTreeToId !== undefined
                  ? tree < directTreeToId.length
                    ? directTreeToId[tree]
                    : -1
                  : tree < directLen
                    ? lazyBaseRef + tree
                    : -1;
              if (calleeId < 0) continue;
              textMeta[textId] |= 1;
              calleeIds[textId] = calleeId;
              varIndex[textId] = -1;
              calleeFlagsApply[textId] = LEVEL_EDGE | BOUND_EDGE;
              calleeFlagsIdent[textId] =
                counts[ownNodes[tree]] > 1 ? LEVEL_EDGE : LEVEL_EDGE | BOUND_EDGE;
            }
          } else {
            const ownDefs = stored.definitions;
            const baseDefId = ownDefs.length > 0 ? (ids.get(ownDefs[0]) ?? -1) : -1;
            const defTotal = definitions.length;
            for (let tree = 0; tree < ownDefs.length; tree++) {
              const textId = names[ownNodes[tree]];
              if ((textMeta[textId] & 1) !== 0) continue;
              const def = ownDefs[tree];
              if (specialNames.has(def.name)) continue;
              const seqId = baseDefId >= 0 ? baseDefId + tree : -1;
              const calleeId =
                seqId >= 0 && seqId < defTotal && getDef(seqId) === def ? seqId : ids.get(def);
              if (calleeId === undefined) continue;
              textMeta[textId] |= 1;
              calleeIds[textId] = calleeId;
              varIndex[textId] = -1;
              calleeFlagsApply[textId] = LEVEL_EDGE | BOUND_EDGE;
              calleeFlagsIdent[textId] =
                def.params.length > 0 ? LEVEL_EDGE : LEVEL_EDGE | BOUND_EDGE;
            }
          }
        }
      }
      let localTextDepth = 0;
      let currentId = 0;
      let currentCallerKey = 0;
      let localOffset = 0;
      let row0 = HAS_EXCEPT_READY;
      let owner = -1;
      const pushLocalTextId = (textId: number) => {
        if (localTextDepth === localTextIds.length) {
          const grown = new Int32Array(localTextIds.length * 2);
          grown.set(localTextIds);
          localTextIds = grown;
        }
        localTextIds[localTextDepth++] = textId;
        localRefCounts[textId]++;
      };
      const unwindLocals = (targetDepth: number) => {
        while (localTextDepth > targetDepth) {
          localRefCounts[localTextIds[--localTextDepth]]--;
        }
      };
      let walkStack = new Int32Array(256);
      let walkSp = 0;
      const growWalkStack = (needed: number) => {
        let cap = walkStack.length;
        while (cap < needed) cap *= 2;
        const next = new Int32Array(cap);
        next.set(walkStack);
        walkStack = next;
        return next;
      };
      const walkStored = (startNode: number): void => {
        const savedLocalDepth = localTextDepth;
        const baseSp = walkSp;
        let stack = walkStack;
        let stackCap = stack.length;
        let sp = baseSp;
        let node = startNode;
        for (;;) {
          const kind = kinds[node];
          if (
            kind === CODE_KINDS.Number ||
            kind === CODE_KINDS.String ||
            kind === CODE_KINDS.Units ||
            kind === CODE_KINDS.ExceptAt
          ) {
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.Identifier) {
            const textId = names[node];
            if (localRefCounts[textId] > 0) {
              let meta = textMeta[textId];
              if (!hasPreMarkedVars && hasVariables && (meta & 1) === 0) {
                resolve(textId);
                meta = textMeta[textId];
              }
              if ((meta & 2) !== 0) row0 |= ABOVE_CONSTANT_BOUND | VARIABLE_LEVEL_FLAGS;
            } else {
              let meta = textMeta[textId];
              if ((meta & 1) === 0) {
                resolve(textId);
                meta = textMeta[textId];
              }
              if ((meta & 4) !== 0) {
                row0 |= rowFlagsIdent[textId];
                let eff = effectFlags[textId];
                if (isTlcGet[textId] === 1) eff |= REPEATED_EFFECT | NON_PRINT_EFFECT;
                if (eff !== 0) {
                  row0 |= eff;
                  if (owner !== -1) lets.effects[owner] |= eff;
                }
                const varIdx = varIndex[textId];
                if (varIdx >= 0) local[localOffset + 1 + (varIdx >>> 5)] |= 1 << (varIdx & 31);
              }
              const calleeId = calleeIds[textId];
              if (calleeId >= 0) {
                const flags = calleeFlagsIdent[textId];
                if (owner === -1) {
                  const stamped = currentCallerKey | flags;
                  if (inlineSeenStamp[calleeId] !== stamped) {
                    inlineSeenStamp[calleeId] = stamped;
                    if (edgeCount === edgeCapacity) growEdges();
                    calleesBuf[edgeCount] = calleeId;
                    edgeFlagsBuf[edgeCount] = flags;
                    ownersBuf[edgeCount] = -1;
                    edgeCount++;
                  }
                } else {
                  if (edgeCount === edgeCapacity) growEdges();
                  calleesBuf[edgeCount] = calleeId;
                  edgeFlagsBuf[edgeCount] = flags;
                  ownersBuf[edgeCount] = owner;
                  edgeCount++;
                }
              } else if (calleeId <= -2) {
                extraCallers.push(currentId);
                extraTargets.push(-calleeId - 2);
              }
            }
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          const first = firsts[node];
          const count = counts[node];
          if (kind === CODE_KINDS.Apply) {
            const textId = names[node];
            if (localRefCounts[textId] > 0) {
              let meta = textMeta[textId];
              if (!hasPreMarkedVars && hasVariables && (meta & 1) === 0) {
                resolve(textId);
                meta = textMeta[textId];
              }
              if ((meta & 2) !== 0) row0 |= ABOVE_CONSTANT_BOUND | VARIABLE_LEVEL_FLAGS;
            } else {
              let meta = textMeta[textId];
              if ((meta & 1) === 0) {
                resolve(textId);
                meta = textMeta[textId];
              }
              if ((meta & 4) !== 0) {
                row0 |= rowFlagsApply[textId];
                let eff = effectFlags[textId];
                if (isTlcGet[textId] === 1) {
                  const isLevelRead =
                    count === 1 &&
                    kinds[operands[first]] === CODE_KINDS.String &&
                    texts[names[operands[first]]] === "level";
                  eff |= isLevelRead ? LEVEL_READ : REPEATED_EFFECT | NON_PRINT_EFFECT;
                }
                if (eff !== 0) {
                  row0 |= eff;
                  if (owner !== -1) lets.effects[owner] |= eff;
                }
                const varIdx = varIndex[textId];
                if (varIdx >= 0) local[localOffset + 1 + (varIdx >>> 5)] |= 1 << (varIdx & 31);
              }
              const calleeId = calleeIds[textId];
              if (calleeId >= 0) {
                const flags = calleeFlagsApply[textId];
                if (owner === -1) {
                  const stamped = currentCallerKey | flags;
                  if (inlineSeenStamp[calleeId] !== stamped) {
                    inlineSeenStamp[calleeId] = stamped;
                    if (edgeCount === edgeCapacity) growEdges();
                    calleesBuf[edgeCount] = calleeId;
                    edgeFlagsBuf[edgeCount] = flags;
                    ownersBuf[edgeCount] = -1;
                    edgeCount++;
                  }
                } else {
                  if (edgeCount === edgeCapacity) growEdges();
                  calleesBuf[edgeCount] = calleeId;
                  edgeFlagsBuf[edgeCount] = flags;
                  ownersBuf[edgeCount] = owner;
                  edgeCount++;
                }
              } else if (calleeId <= -2) {
                extraCallers.push(currentId);
                extraTargets.push(-calleeId - 2);
              }
            }
            if (count === 1) {
              node = operands[first];
              continue;
            }
            if (count > 1) {
              const extra = count - 1;
              if (sp + extra > stackCap) {
                stack = growWalkStack(sp + extra);
                stackCap = stack.length;
              }
              for (let slot = first + extra; slot > first; slot--) stack[sp++] = operands[slot];
              node = operands[first];
              continue;
            }
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.FieldAccess) {
            node = operands[first];
            continue;
          }
          if (kind === CODE_KINDS.If) {
            if (sp + 2 > stackCap) {
              stack = growWalkStack(sp + 2);
              stackCap = stack.length;
            }
            stack[sp++] = operands[first + 2];
            stack[sp++] = operands[first + 1];
            node = operands[first];
            continue;
          }
          if (kind === CODE_KINDS.Let) {
            const outer = owner;
            const defEnd = first + count - 1;
            const letSavedDepth = localTextDepth;
            walkSp = sp;
            for (let slot = first; slot < defEnd; slot++) {
              const innerDef = operands[slot];
              owner = lets.parents.push(outer) - 1;
              lets.effects.push(0);
              const innerFirst = firsts[innerDef];
              const innerParams = counts[innerDef] - 1;
              const innerDepth = localTextDepth;
              for (let paramIndex = 0; paramIndex < innerParams; paramIndex++) {
                pushLocalTextId(names[operands[innerFirst + paramIndex]]);
              }
              walkStored(operands[innerFirst + innerParams]);
              unwindLocals(innerDepth);
              pushLocalTextId(names[innerDef]);
              owner = outer;
            }
            if (sp === baseSp) {
              stack = walkStack;
              stackCap = stack.length;
              node = operands[defEnd];
              continue;
            }
            walkStored(operands[defEnd]);
            unwindLocals(letSavedDepth);
            stack = walkStack;
            stackCap = stack.length;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.Record) {
            if (count > 0) {
              const extra = count - 1;
              if (extra > 0) {
                if (sp + extra > stackCap) {
                  stack = growWalkStack(sp + extra);
                  stackCap = stack.length;
                }
                for (let slot = first + extra; slot > first; slot--) {
                  stack[sp++] = operands[firsts[operands[slot]]];
                }
              }
              node = operands[firsts[operands[first]]];
              continue;
            }
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.Except) {
            row0 |= HAS_EXCEPT;
            for (let slot = first + count - 1; slot > first; slot--) {
              const update = operands[slot];
              const updateFirst = firsts[update];
              const steps = counts[update] - 1;
              if (sp + 1 > stackCap) {
                stack = growWalkStack(sp + 1);
                stackCap = stack.length;
              }
              stack[sp++] = operands[updateFirst + steps];
              for (let index = updateFirst + steps - 1; index >= updateFirst; index--) {
                const step = operands[index];
                if (kinds[step] !== CODE_KINDS.FieldStep) {
                  const stepFirst = firsts[step];
                  const stepCount = counts[step];
                  if (sp + stepCount > stackCap) {
                    stack = growWalkStack(sp + stepCount);
                    stackCap = stack.length;
                  }
                  for (
                    let argument = stepFirst + stepCount - 1;
                    argument >= stepFirst;
                    argument--
                  ) {
                    stack[sp++] = operands[argument];
                  }
                }
              }
            }
            node = operands[first];
            continue;
          }
          if (kind === CODE_KINDS.FunctionConstruction || kind === CODE_KINDS.Exists) {
            if (kind === CODE_KINDS.FunctionConstruction) row0 &= ~NO_BODY_CONSTRUCT;
            const bodySlot = first + count - 1;
            walkSp = sp;
            for (let slot = first; slot < bodySlot; slot++) {
              walkStored(operands[firsts[operands[slot]]]);
            }
            const depthBefore = localTextDepth;
            for (let slot = first; slot < bodySlot; slot++) {
              pushLocalTextId(names[operands[slot]]);
            }
            walkStored(operands[bodySlot]);
            unwindLocals(depthBefore);
            stack = walkStack;
            stackCap = stack.length;
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (count === 1) {
            node = operands[first];
            continue;
          }
          if (count > 1) {
            const extra = count - 1;
            if (sp + extra > stackCap) {
              stack = growWalkStack(sp + extra);
              stackCap = stack.length;
            }
            for (let slot = first + extra; slot > first; slot--) stack[sp++] = operands[slot];
            node = operands[first];
            continue;
          }
          if (sp === baseSp) break;
          node = stack[--sp];
        }
        walkSp = baseSp;
        if (localTextDepth !== savedLocalDepth) unwindLocals(savedLocalDepth);
      };
      const defNodes = stored.definitionNodes;
      const bodyNodes = stored.bodyNodes;
      const walkExtra = (startNode: number, onTarget: (targetId: number) => void): number => {
        const savedLocalDepth = localTextDepth;
        const baseSp = walkSp;
        let stack = walkStack;
        let stackCap = stack.length;
        let sp = baseSp;
        let node = startNode;
        let extraRow0 = HAS_EXCEPT_READY;
        for (;;) {
          const kind = kinds[node];
          if (
            kind === CODE_KINDS.Number ||
            kind === CODE_KINDS.String ||
            kind === CODE_KINDS.Units ||
            kind === CODE_KINDS.ExceptAt
          ) {
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.Identifier) {
            const textId = names[node];
            if (localRefCounts[textId] === 0) {
              let meta = textMeta[textId];
              if ((meta & 1) === 0) {
                resolve(textId);
                meta = textMeta[textId];
              }
              if ((meta & 4) !== 0) {
                let eff = effectFlags[textId];
                if (isTlcGet[textId] === 1) eff |= REPEATED_EFFECT | NON_PRINT_EFFECT;
                extraRow0 |= eff;
              }
              const calleeId = calleeIds[textId];
              if (calleeId >= 0) onTarget(calleeId);
              else if (calleeId <= -2) onTarget(-calleeId - 2);
            }
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          const first = firsts[node];
          const count = counts[node];
          if (kind === CODE_KINDS.Apply) {
            const textId = names[node];
            if (localRefCounts[textId] === 0) {
              let meta = textMeta[textId];
              if ((meta & 1) === 0) {
                resolve(textId);
                meta = textMeta[textId];
              }
              if ((meta & 4) !== 0) {
                let eff = effectFlags[textId];
                if (isTlcGet[textId] === 1) {
                  const isLevelRead =
                    count === 1 &&
                    kinds[operands[first]] === CODE_KINDS.String &&
                    texts[names[operands[first]]] === "level";
                  eff |= isLevelRead ? LEVEL_READ : REPEATED_EFFECT | NON_PRINT_EFFECT;
                }
                extraRow0 |= eff;
              }
              const calleeId = calleeIds[textId];
              if (calleeId >= 0) onTarget(calleeId);
              else if (calleeId <= -2) onTarget(-calleeId - 2);
            }
            if (count === 1) {
              node = operands[first];
              continue;
            }
            if (count > 1) {
              const extra = count - 1;
              if (sp + extra > stackCap) {
                stack = growWalkStack(sp + extra);
                stackCap = stack.length;
              }
              for (let slot = first + extra; slot > first; slot--) stack[sp++] = operands[slot];
              node = operands[first];
              continue;
            }
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.FieldAccess) {
            node = operands[first];
            continue;
          }
          if (kind === CODE_KINDS.If) {
            if (sp + 2 > stackCap) {
              stack = growWalkStack(sp + 2);
              stackCap = stack.length;
            }
            stack[sp++] = operands[first + 2];
            stack[sp++] = operands[first + 1];
            node = operands[first];
            continue;
          }
          if (kind === CODE_KINDS.Let) {
            const defEnd = first + count - 1;
            const letSavedDepth = localTextDepth;
            walkSp = sp;
            for (let slot = first; slot < defEnd; slot++) {
              const innerDef = operands[slot];
              const innerFirst = firsts[innerDef];
              const innerParams = counts[innerDef] - 1;
              const innerDepth = localTextDepth;
              for (let paramIndex = 0; paramIndex < innerParams; paramIndex++) {
                pushLocalTextId(names[operands[innerFirst + paramIndex]]);
              }
              extraRow0 |= walkExtra(operands[innerFirst + innerParams], onTarget);
              unwindLocals(innerDepth);
              pushLocalTextId(names[innerDef]);
            }
            if (sp === baseSp) {
              stack = walkStack;
              stackCap = stack.length;
              node = operands[defEnd];
              continue;
            }
            extraRow0 |= walkExtra(operands[defEnd], onTarget);
            unwindLocals(letSavedDepth);
            stack = walkStack;
            stackCap = stack.length;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.Record) {
            if (count > 0) {
              const extra = count - 1;
              if (extra > 0) {
                if (sp + extra > stackCap) {
                  stack = growWalkStack(sp + extra);
                  stackCap = stack.length;
                }
                for (let slot = first + extra; slot > first; slot--) {
                  stack[sp++] = operands[firsts[operands[slot]]];
                }
              }
              node = operands[firsts[operands[first]]];
              continue;
            }
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (kind === CODE_KINDS.Except) {
            extraRow0 |= HAS_EXCEPT;
            for (let slot = first + count - 1; slot > first; slot--) {
              const update = operands[slot];
              const updateFirst = firsts[update];
              const steps = counts[update] - 1;
              if (sp + 1 > stackCap) {
                stack = growWalkStack(sp + 1);
                stackCap = stack.length;
              }
              stack[sp++] = operands[updateFirst + steps];
              for (let index = updateFirst + steps - 1; index >= updateFirst; index--) {
                const step = operands[index];
                if (kinds[step] !== CODE_KINDS.FieldStep) {
                  const stepFirst = firsts[step];
                  const stepCount = counts[step];
                  if (sp + stepCount > stackCap) {
                    stack = growWalkStack(sp + stepCount);
                    stackCap = stack.length;
                  }
                  for (
                    let argument = stepFirst + stepCount - 1;
                    argument >= stepFirst;
                    argument--
                  ) {
                    stack[sp++] = operands[argument];
                  }
                }
              }
            }
            node = operands[first];
            continue;
          }
          if (kind === CODE_KINDS.FunctionConstruction || kind === CODE_KINDS.Exists) {
            const bodySlot = first + count - 1;
            walkSp = sp;
            for (let slot = first; slot < bodySlot; slot++) {
              extraRow0 |= walkExtra(operands[firsts[operands[slot]]], onTarget);
            }
            const depthBefore = localTextDepth;
            for (let slot = first; slot < bodySlot; slot++) {
              pushLocalTextId(names[operands[slot]]);
            }
            extraRow0 |= walkExtra(operands[bodySlot], onTarget);
            unwindLocals(depthBefore);
            stack = walkStack;
            stackCap = stack.length;
            if (sp === baseSp) break;
            node = stack[--sp];
            continue;
          }
          if (count === 1) {
            node = operands[first];
            continue;
          }
          if (count > 1) {
            const extra = count - 1;
            if (sp + extra > stackCap) {
              stack = growWalkStack(sp + extra);
              stackCap = stack.length;
            }
            for (let slot = first + extra; slot > first; slot--) stack[sp++] = operands[slot];
            node = operands[first];
            continue;
          }
          if (sp === baseSp) break;
          node = stack[--sp];
        }
        walkSp = baseSp;
        if (localTextDepth !== savedLocalDepth) unwindLocals(savedLocalDepth);
        return extraRow0;
      };
      const table: StoredTextTable = {
        collect: (id: number, tree: number) => {
          const defNode = defNodes[tree];
          const bodyNode = bodyNodes[tree];
          const bodyKind = kinds[bodyNode];
          if (
            counts[defNode] === 1 &&
            (bodyKind === CODE_KINDS.Units ||
              bodyKind === CODE_KINDS.Number ||
              bodyKind === CODE_KINDS.String)
          ) {
            letStarts[id] = lets.parents.length;
            local[id * words] = HAS_EXCEPT_READY | NO_BODY_CONSTRUCT;
            localImpurity[id] = 0;
            return;
          }
          currentId = id;
          currentCallerKey = id << 4;
          localOffset = id * words;
          letStarts[id] = lets.parents.length;
          row0 = HAS_EXCEPT_READY | NO_BODY_CONSTRUCT;
          owner = -1;
          const defFirst = firsts[defNode];
          const paramCount = counts[defNode] - 1;
          for (let paramIndex = 0; paramIndex < paramCount; paramIndex++) {
            pushLocalTextId(names[operands[defFirst + paramIndex]]);
          }
          walkStored(bodyNode);
          unwindLocals(0);
          local[localOffset] = row0;
          localImpurity[id] = row0 & PURITY_MASK;
        },
        collectExtra: (tree: number, onTarget: (targetId: number) => void) => {
          const defNode = defNodes[tree];
          const defFirst = firsts[defNode];
          const paramCount = counts[defNode] - 1;
          for (let paramIndex = 0; paramIndex < paramCount; paramIndex++) {
            pushLocalTextId(names[operands[defFirst + paramIndex]]);
          }
          const result = walkExtra(bodyNodes[tree], onTarget);
          unwindLocals(0);
          return result;
        },
      };
      storedTables.set(stored, table);
      lastStored = stored;
      lastTable = table;
      return table;
    };
    getStoredTableForExtra = getStoredTextTable;
    const directLazyGroup = ids.getLazyGroup();
    const directLazyStored =
      directLazyGroup?.stored?.accepted !== undefined ? directLazyGroup.stored : undefined;
    const directLazyBase = directLazyStored !== undefined ? ids.getLazyBase() : -1;
    const directLazyEnd = directLazyBase >= 0 ? directLazyBase + ids.getLazyLen() : -1;
    const prefixKey = directLazyStored?.prefixKey;
    const prefixTreeCount = directLazyStored?.prefixTreeCount ?? 0;
    const directTreeToIdForPrefix = ids.getLazyTreeToId();
    const canUseFactsPrefix =
      directLazyStored !== undefined &&
      directLazyBase >= 0 &&
      prefixKey !== undefined &&
      prefixTreeCount > 100 &&
      prefixTreeCount <= ids.getLazyLen();
    const factsPrefixCacheKey = canUseFactsPrefix
      ? (() => {
          const prefixTextCount = directLazyStored.prefixTextCount ?? 0;
          const prefixTextIds = directLazyStored.code.textIds;
          const isTailActionKey = (k: string): boolean => {
            if (
              !/^(?:Check\d+(?:(?:CheckStepOf|FaultStepOf|SettledStepOf)Convert\d+)?|Convert\d+|Construct\d+)(?:@ProgramCode)?$/.test(
                k,
              )
            ) {
              return false;
            }
            if (prefixTextCount > 0 && prefixTextIds !== undefined) {
              const shortName = k.endsWith("@ProgramCode") ? k.slice(0, -12) : k;
              const tid = prefixTextIds.get(shortName);
              if (tid !== undefined && tid < prefixTextCount) return false;
            }
            return true;
          };
          const builtinKeys: string[] = [];
          for (const [key, builtin] of environment.builtins) {
            if (!isTailActionKey(key)) builtinKeys.push(getBuiltinKey(key, builtin));
          }
          const replacedKeys: string[] = [];
          for (const key of environment.replacedDefinitions.keys()) {
            if (!isTailActionKey(key)) replacedKeys.push(key);
          }
          const constantKeys: string[] = [];
          const prefixHasCodeArgs = directLazyStored.code.textIds?.has("CodeArgs") === true;
          for (const key of environment.constants.keys()) {
            if (key !== "CodeArgs" || prefixHasCodeArgs) constantKeys.push(key);
          }
          let substKey = "";
          if (environment.substitutions.size > 0) {
            for (const [sk, sv] of environment.substitutions) substKey += `${sk}=${sv},`;
          }
          return `${prefixKey}\0${words}\0${prefixTreeCount}\0${environment.variables.join(",")}\0${builtinKeys.join(",")}\0${constantKeys.toSorted().join(",")}\0${substKey}\0${replacedKeys.join(",")}`;
        })()
      : undefined;
    let activeFactsSnap: FactsPrefixSnapshot | undefined;
    let activeResolvedExt: Int32Array | undefined;
    let activeResolvedExtraTargets: Int32Array | undefined;
    let activePrefixTreeIds: Int32Array | undefined;
    let activeEdgeCursor = 0;
    let activeLetCursor = 0;
    let activeExtraCursor = 0;
    // Recording state when factsPrefixCache misses:
    let recordingFactsPrefix = false;
    let recLocal: Uint32Array | undefined;
    let recLocalImpurity: Uint32Array | undefined;
    let recEdgeCounts: Int32Array | undefined;
    let recLetCounts: Int32Array | undefined;
    let recLetStartOffsets: Int32Array | undefined;
    let recCalleesBuf: Int32Array | undefined;
    let recEdgeFlagsBuf: Uint8Array | undefined;
    let recOwnersBuf: Int32Array | undefined;
    let recEdgeLen = 0;
    let recLetParentsBuf: Int32Array | undefined;
    let recLetEffectsBuf: Uint32Array | undefined;
    let recLetLen = 0;
    let recExtraCallerTrees: number[] | undefined;
    let recExtraTargetsRaw: number[] | undefined;
    let recTreesCollected = 0;
    let recIdToTree: Int32Array | undefined;
    if (canUseFactsPrefix && factsPrefixCacheKey !== undefined && directLazyStored !== undefined) {
      const pTreeIds = new Int32Array(prefixTreeCount);
      if (directTreeToIdForPrefix !== undefined) {
        for (let t = 0; t < prefixTreeCount; t++) pTreeIds[t] = directTreeToIdForPrefix[t];
      } else {
        for (let t = 0; t < prefixTreeCount; t++) pTreeIds[t] = directLazyBase + t;
      }
      activePrefixTreeIds = pTreeIds;
      const snap = getFactsPrefixSnapshot(factsPrefixCacheKey);
      if (snap !== undefined) {
        const extCount = snap.extNames.length;
        const resolvedExt = new Int32Array(extCount);
        let allResolved = true;
        let tailNameToId: Map<string, number> | undefined;
        const ensureTailMap = () => {
          if (tailNameToId !== undefined) return tailNameToId;
          tailNameToId = new Map<string, number>();
          const sCode = directLazyStored.code;
          const sDefs = directLazyStored.definitionNodes;
          const sNames = sCode.names;
          const sTexts = sCode.texts;
          const lazyLen = ids.getLazyLen();
          for (let t = prefixTreeCount; t < lazyLen; t++) {
            const tid =
              directTreeToIdForPrefix !== undefined
                ? directTreeToIdForPrefix[t]
                : directLazyBase + t;
            if (tid >= 0) tailNameToId.set(sTexts[sNames[sDefs[t]]], tid);
          }
          return tailNameToId;
        };
        for (let ei = 0; ei < extCount; ei++) {
          const extName = snap.extNames[ei];
          if (snap.extIsProgramCode[ei] === 1) {
            const tid = ensureTailMap().get(extName);
            if (tid !== undefined) {
              resolvedExt[ei] = tid;
              continue;
            }
          }
          const targetName =
            hasSubstitutions && environment.substitutions.has(extName)
              ? (environment.substitutions.get(extName) ?? extName)
              : extName;
          const targetDef =
            environment.definitions.get(targetName) ??
            (directLazyStored.accepted !== undefined
              ? environment.definitions.get(directLazyStored.accepted.getKey(targetName))
              : undefined);
          const targetId = targetDef === undefined ? undefined : ids.get(targetDef);
          if (targetId === undefined) {
            allResolved = false;
            break;
          }
          resolvedExt[ei] = targetId;
        }
        const resolvedExtraTargets = new Int32Array(snap.extraTargetNames.length);
        if (allResolved && snap.extraTargetNames.length > 0) {
          const replacedByName = new Map<string, number>();
          for (let ri = 0; ri < extraReplaced.length; ri++) {
            replacedByName.set(extraReplaced[ri].name, definitions.length + ri);
          }
          for (let ei = 0; ei < snap.extraTargetNames.length; ei++) {
            const targetId = replacedByName.get(snap.extraTargetNames[ei]);
            if (targetId === undefined) {
              allResolved = false;
              break;
            }
            resolvedExtraTargets[ei] = targetId;
          }
        }
        if (allResolved) {
          activeFactsSnap = snap;
          activeResolvedExt = resolvedExt;
          activeResolvedExtraTargets = resolvedExtraTargets;
          const canFastFp =
            !forceFullReplay &&
            snap.finalState !== undefined &&
            snap.finalState.shownExcept !== null &&
            snap.finalState.extShownExcept !== null &&
            onLocalFacts === undefined;
          if (canFastFp) {
            fastFixedPointSnap = snap;
            fastFixedPointTreeIds = pTreeIds;
            fastFixedPointResolvedExt = resolvedExt;
            fastFixedPointActive = true;
            if (prefixTreeCount > 0 && onCachedFacts === undefined) {
              const runs: {
                readonly start: number;
                readonly end: number;
                readonly offset: number;
              }[] = [];
              let allValid = pTreeIds[0] >= 0;
              if (allValid) {
                let runStartTree = 0;
                let runStartId = pTreeIds[0];
                let prevId = runStartId;
                for (let t = 1; t < prefixTreeCount; t++) {
                  const curId = pTreeIds[t];
                  if (curId < 0) {
                    allValid = false;
                    break;
                  }
                  if (curId !== prevId + 1) {
                    runs.push({ start: runStartId, end: prevId + 1, offset: runStartTree });
                    runStartTree = t;
                    runStartId = curId;
                  }
                  prevId = curId;
                }
                if (allValid) {
                  runs.push({ start: runStartId, end: prevId + 1, offset: runStartTree });
                  if (runs.length > 1) {
                    runs.sort((a, b) => a.start - b.start);
                    for (let ri = 1; ri < runs.length; ri++) {
                      if (runs[ri].start < runs[ri - 1].end) {
                        allValid = false;
                        break;
                      }
                    }
                  }
                }
              }
              fastFixedPointRanges = allValid && runs.length <= 64 ? runs : [];
            } else {
              fastFixedPointRanges = [];
            }
          } else {
            fastFixedPointActive = false;
            fastFixedPointRanges = [];
            const neededEdges = snap.callees.length + 16384;
            if (edgeCapacity < neededEdges) {
              while (edgeCapacity < neededEdges) edgeCapacity *= 2;
              calleesBuf = new Int32Array(edgeCapacity);
              edgeFlagsBuf = new Uint8Array(edgeCapacity);
              ownersBuf = new Int32Array(edgeCapacity);
            }
          }
        }
      }
      if (activeFactsSnap === undefined) {
        recordingFactsPrefix = true;
        recLocal = new Uint32Array(prefixTreeCount * words);
        recLocalImpurity = new Uint32Array(prefixTreeCount);
        recEdgeCounts = new Int32Array(prefixTreeCount);
        recLetCounts = new Int32Array(prefixTreeCount);
        recLetStartOffsets = new Int32Array(prefixTreeCount);
        recCalleesBuf = new Int32Array(Math.max(1024, prefixTreeCount * 4));
        recEdgeFlagsBuf = new Uint8Array(recCalleesBuf.length);
        recOwnersBuf = new Int32Array(recCalleesBuf.length);
        recLetParentsBuf = new Int32Array(Math.max(1024, prefixTreeCount));
        recLetEffectsBuf = new Uint32Array(recLetParentsBuf.length);
        recExtraCallerTrees = [];
        recExtraTargetsRaw = [];
        recIdToTree = new Int32Array(definitions.length).fill(-1);
        for (let t = 0; t < prefixTreeCount; t++) {
          const tid = pTreeIds[t];
          if (tid >= 0 && tid < definitions.length) recIdToTree[tid] = t;
        }
      }
    }
    const useFpSkipInCollect =
      fastFixedPointActive &&
      activeFactsSnap !== undefined &&
      directLazyStored !== undefined &&
      onCachedFacts === undefined &&
      fastFixedPointRanges.length > 0;
    const directLazyTable =
      directLazyStored !== undefined
        ? getStoredTextTable(
            directLazyStored,
            useFpSkipInCollect && prefixTreeCount > ids.getLazyLen() >>> 1,
          )
        : undefined;
    const usePackSkipInCollect =
      packFastFpActive && !forceFullReplay && packClusterSnap !== undefined;
    const packRangeCountInCollect = usePackSkipInCollect ? packClusterRanges.length : 0;
    let packRangeCursorInCollect = 0;
    const fpRangeCountInCollect = useFpSkipInCollect ? fastFixedPointRanges.length : 0;
    let fpRangeCursorInCollect = 0;
    for (let id = 0; id < definitions.length; id++) {
      if (
        packRangeCursorInCollect < packRangeCountInCollect &&
        id === packClusterRanges[packRangeCursorInCollect].start
      ) {
        const pr = packClusterRanges[packRangeCursorInCollect++];
        const len = pr.end - pr.start;
        const cSnap = packClusterSnap!;
        edgeStarts.fill(edgeCount, pr.start, pr.end);
        local.set(
          cSnap.clusterLocal.subarray(pr.offset * words, (pr.offset + len) * words),
          pr.start * words,
        );
        localImpurity.set(
          cSnap.clusterLocalImpurity.subarray(pr.offset, pr.offset + len),
          pr.start,
        );
        packFastFpSkippedLets = true;
        letFirsts.fill(lets.parents.length, pr.start, pr.end);
        id = pr.end - 1;
        continue;
      }
      if (fpRangeCursorInCollect < fpRangeCountInCollect) {
        while (
          fpRangeCursorInCollect < fpRangeCountInCollect &&
          fastFixedPointRanges[fpRangeCursorInCollect].end <= id
        ) {
          fpRangeCursorInCollect++;
        }
        if (
          fpRangeCursorInCollect < fpRangeCountInCollect &&
          id === fastFixedPointRanges[fpRangeCursorInCollect].start
        ) {
          const fr = fastFixedPointRanges[fpRangeCursorInCollect++];
          const len = fr.end - fr.start;
          const snap = activeFactsSnap!;
          edgeStarts.fill(edgeCount, fr.start, fr.end);
          local.set(
            snap.local.subarray(fr.offset * words, (fr.offset + len) * words),
            fr.start * words,
          );
          localImpurity.set(snap.localImpurity.subarray(fr.offset, fr.offset + len), fr.start);
          fastFixedPointSkippedLets = true;
          letFirsts.fill(lets.parents.length, fr.start, fr.end);
          id = fr.end - 1;
          continue;
        }
      }
      edgeStarts[id] = edgeCount;
      letFirsts[id] = lets.parents.length;
      if (directLazyTable !== undefined && id >= directLazyBase && id < directLazyEnd) {
        const tree = ids.getLazyTreeAtId(id);
        if (tree >= 0) {
          if (
            activeFactsSnap !== undefined &&
            activeResolvedExt !== undefined &&
            activeResolvedExtraTargets !== undefined &&
            activePrefixTreeIds !== undefined &&
            tree < prefixTreeCount
          ) {
            const snap = activeFactsSnap;
            const dstLocal = id * words;
            const srcLocal = tree * words;
            for (let wi = 0; wi < words; wi++) local[dstLocal + wi] = snap.local[srcLocal + wi];
            localImpurity[id] = snap.localImpurity[tree];
            const baseLet = lets.parents.length;
            letStarts[id] = baseLet + snap.letStartOffsets[tree];
            const lCount = snap.letCounts[tree];
            const snapLetParents = snap.letParents;
            const snapLetEffects =
              fastFixedPointActive && snap.finalState !== undefined
                ? snap.finalState.letEffects
                : snap.letEffects;
            for (let li = 0; li < lCount; li++) {
              const p = snapLetParents[activeLetCursor + li];
              lets.parents.push(p === -1 ? -1 : baseLet + p);
              lets.effects.push(snapLetEffects[activeLetCursor + li]);
            }
            activeLetCursor += lCount;
            if (!fastFixedPointActive) {
              const eCount = snap.edgeCounts[tree];
              if (eCount > 0) {
                while (edgeCount + eCount > edgeCapacity) growEdges();
                const snapCallees = snap.callees;
                const snapFlags = snap.edgeFlags;
                const snapOwners = snap.owners;
                for (let ei = 0; ei < eCount; ei++) {
                  const raw = snapCallees[activeEdgeCursor + ei];
                  calleesBuf[edgeCount + ei] =
                    raw >= 0 ? activePrefixTreeIds[raw] : activeResolvedExt[-raw - 2];
                  edgeFlagsBuf[edgeCount + ei] = snapFlags[activeEdgeCursor + ei];
                  const own = snapOwners[activeEdgeCursor + ei];
                  ownersBuf[edgeCount + ei] = own === -1 ? -1 : baseLet + own;
                }
                edgeCount += eCount;
                activeEdgeCursor += eCount;
              }
              const relExtraTrees = snap.relExtraCallerTrees;
              const relExtraSlots = snap.extraTargetSlots;
              while (
                activeExtraCursor < relExtraTrees.length &&
                relExtraTrees[activeExtraCursor] === tree
              ) {
                extraCallers.push(id);
                extraTargets.push(activeResolvedExtraTargets[relExtraSlots[activeExtraCursor]]);
                activeExtraCursor++;
              }
            }
            continue;
          }
          const eStart = edgeCount;
          const lStart = lets.parents.length;
          const xStart = extraCallers.length;
          directLazyTable.collect(id, tree);
          if (recordingFactsPrefix && tree < prefixTreeCount && recTreesCollected === tree) {
            recTreesCollected++;
            const dstLocal = tree * words;
            const srcLocal = id * words;
            for (let wi = 0; wi < words; wi++) recLocal![dstLocal + wi] = local[srcLocal + wi];
            recLocalImpurity![tree] = localImpurity[id];
            const eCount = edgeCount - eStart;
            const lCount = lets.parents.length - lStart;
            recEdgeCounts![tree] = eCount;
            recLetCounts![tree] = lCount;
            recLetStartOffsets![tree] = letStarts[id] - lStart;
            if (eCount > 0) {
              if (recEdgeLen + eCount > recCalleesBuf!.length) {
                let nextCap = recCalleesBuf!.length * 2;
                while (nextCap < recEdgeLen + eCount) nextCap *= 2;
                const nc = new Int32Array(nextCap);
                nc.set(recCalleesBuf!);
                recCalleesBuf = nc;
                const nf = new Uint8Array(nextCap);
                nf.set(recEdgeFlagsBuf!);
                recEdgeFlagsBuf = nf;
                const no = new Int32Array(nextCap);
                no.set(recOwnersBuf!);
                recOwnersBuf = no;
              }
              for (let ei = 0; ei < eCount; ei++) {
                recCalleesBuf![recEdgeLen + ei] = calleesBuf[eStart + ei];
                recEdgeFlagsBuf![recEdgeLen + ei] = edgeFlagsBuf[eStart + ei];
                const rawOwn = ownersBuf[eStart + ei];
                recOwnersBuf![recEdgeLen + ei] = rawOwn === -1 ? -1 : rawOwn - lStart;
              }
              recEdgeLen += eCount;
            }
            if (lCount > 0) {
              if (recLetLen + lCount > recLetParentsBuf!.length) {
                let nextCap = recLetParentsBuf!.length * 2;
                while (nextCap < recLetLen + lCount) nextCap *= 2;
                const np = new Int32Array(nextCap);
                np.set(recLetParentsBuf!);
                recLetParentsBuf = np;
                const ne = new Uint32Array(nextCap);
                ne.set(recLetEffectsBuf!);
                recLetEffectsBuf = ne;
              }
              for (let li = 0; li < lCount; li++) {
                const rawP = lets.parents[lStart + li];
                recLetParentsBuf![recLetLen + li] = rawP === -1 ? -1 : rawP - lStart;
                recLetEffectsBuf![recLetLen + li] = lets.effects[lStart + li];
              }
              recLetLen += lCount;
            }
            for (let xi = xStart; xi < extraCallers.length; xi++) {
              recExtraCallerTrees!.push(tree);
              recExtraTargetsRaw!.push(extraTargets[xi]);
            }
          }
          continue;
        }
      }
      const definition = getDef(id);

      if (definition.kind === "Operator") {
        if (isPureConstantLazyDefinition(definition)) {
          letStarts[id] = lets.parents.length;
          local[id * words] = HAS_EXCEPT_READY | NO_BODY_CONSTRUCT;
          continue;
        }
        const lazyStored = getLazyStoredBody(definition);
        if (lazyStored !== undefined && lazyStored.stored.accepted !== undefined) {
          getStoredTextTable(lazyStored.stored).collect(id, lazyStored.tree);
          continue;
        }
      }
      const entry = preparedEntries?.get(definition);
      const packIndex = entry === undefined ? -1 : entry >>> PACK_SLOT_BITS;
      const pack =
        packIndex === -1 || preparedPacks === undefined ? undefined : preparedPacks[packIndex];
      if (pack !== undefined && pack.words === words && entry !== undefined) {
        const slot = entry & PACK_SLOT_MASK;
        const base = lets.parents.length;
        letStarts[id] = base;
        const letStart = pack.letStarts[slot];
        const letEnd = pack.letStarts[slot + 1];
        const packLetParents = pack.letParents;
        const packLetEffects = pack.letEffects;
        for (let letIndex = letStart; letIndex < letEnd; letIndex++) {
          const parent = packLetParents[letIndex];
          lets.parents.push(parent === -1 ? -1 : base + parent);
          lets.effects.push(packLetEffects[letIndex]);
        }
        const resolved = resolvedPacks[packIndex];
        const resolvedIds = resolved.calleeIds;
        const resolvedFlags = resolved.extraFlags;
        const edgeStart = pack.edgeStarts[slot];
        const edgeEnd = pack.edgeStarts[slot + 1];
        const packEdgeNameIds = pack.edgeNameIds;
        const packEdgeFlags = pack.edgeFlags;
        const packOwners = pack.owners;
        for (let edgeIndex = edgeStart; edgeIndex < edgeEnd; edgeIndex++) {
          const nameId = packEdgeNameIds[edgeIndex];
          const targetId = resolvedIds[nameId];
          if (targetId >= 0) {
            const edgeOwner = packOwners[edgeIndex];
            pushEdge(
              targetId,
              packEdgeFlags[edgeIndex] | resolvedFlags[nameId],
              edgeOwner === -1 ? -1 : base + edgeOwner,
            );
          } else if (targetId <= -2) {
            extraCallers.push(id);
            extraTargets.push(-targetId - 2);
          }
        }
        const rowOffset = slot * words;
        const localOffset = id * words;
        const packRows = pack.rows;
        for (let word = 0; word < words; word++) {
          local[localOffset + word] = packRows[rowOffset + word];
        }
        localImpurity[id] = local[localOffset] & PURITY_MASK;
        continue;
      }
      const mapped = hasPreparedMap ? preparedMap.get(definition) : undefined;
      if (mapped !== undefined && mapped.row.length === words) {
        const base = lets.parents.length;
        letStarts[id] = base;
        for (let letIndex = 0; letIndex < mapped.letParents.length; letIndex++) {
          const parent = mapped.letParents[letIndex];
          lets.parents.push(parent === -1 ? -1 : base + parent);
          lets.effects.push(mapped.letEffects[letIndex]);
        }
        for (let edgeIndex = 0; edgeIndex < mapped.names.length; edgeIndex++) {
          const name = mapped.names[edgeIndex];
          const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
          const callee = getAnalyzedDefinition(environment, target);
          if (callee !== undefined) {
            const flags =
              mapped.edgeFlags[edgeIndex] |
              (hasConstants && environment.constants.has(name) ? OVERRIDDEN_EDGE : 0) |
              (hasSubstitutions && environment.substitutions.has(name) ? SUBSTITUTE_EDGE : 0);
            const owner = mapped.owners[edgeIndex];
            addEdge(callee, flags, owner === -1 ? -1 : base + owner);
          } else if (hasExtraReplaced) {
            const replaced = environment.replacedDefinitions.get(target);
            const extraId = replaced === undefined ? undefined : extraIds.get(replaced);
            if (extraId !== undefined) {
              extraCallers.push(id);
              extraTargets.push(extraId);
            }
          }
        }
        local.set(mapped.row, id * words);
        localImpurity[id] = mapped.row[0] & PURITY_MASK;
        continue;
      }
      if (
        definition.kind === "Operator" &&
        definition.params.length === 0 &&
        !(hasVariables && !substitutionFrames.isEmpty) &&
        (definition.body.kind === "Number" || definition.body.kind === "String")
      ) {
        local[id * words] = HAS_EXCEPT_READY;
        localImpurity[id] = 0;
        continue;
      }
      const addReplacedEdge = !hasExtraReplaced
        ? undefined
        : (callee: Definition) => {
            const targetId = extraIds.get(callee);
            if (targetId !== undefined) {
              extraCallers.push(id);
              extraTargets.push(targetId);
            }
          };
      const row = collectEdges(definition, environment, words, lets, addEdge, addReplacedEdge);
      local.set(row, id * words);
      localImpurity[id] = row[0] & PURITY_MASK;
    }
    if (
      recordingFactsPrefix &&
      recTreesCollected === prefixTreeCount &&
      factsPrefixCacheKey !== undefined &&
      directLazyStored !== undefined &&
      recIdToTree !== undefined
    ) {
      const addedExtra = recExtraCallerTrees!.length;
      const relExtraCallerTrees = new Int32Array(addedExtra);
      const extraTargetSlots = new Int32Array(addedExtra);
      const extraTargetNames: string[] = [];
      const extraTargetToSlot = new Map<number, number>();
      let extraOk = true;
      for (let xi = 0; xi < addedExtra; xi++) {
        const rawTarget = recExtraTargetsRaw![xi];
        const extraIdx = rawTarget - definitions.length;
        if (extraIdx < 0 || extraIdx >= extraReplaced.length) {
          extraOk = false;
          break;
        }
        relExtraCallerTrees[xi] = recExtraCallerTrees![xi];
        let slot = extraTargetToSlot.get(rawTarget);
        if (slot === undefined) {
          slot = extraTargetNames.length;
          extraTargetToSlot.set(rawTarget, slot);
          extraTargetNames.push(extraReplaced[extraIdx].name);
        }
        extraTargetSlots[xi] = slot;
      }
      if (extraOk) {
        const isDeadPrefixTarget = new Uint8Array(prefixTreeCount);
        for (let t = 0; t < prefixTreeCount; t++) {
          if (recEdgeCounts![t] !== 0 || recLocalImpurity![t] !== 0) continue;
          const base = t * words;
          if ((recLocal![base] & ~(HAS_EXCEPT_READY | NO_BODY_CONSTRUCT)) !== 0) continue;
          let clean = true;
          for (let wi = 1; wi < words; wi++) {
            if (recLocal![base + wi] !== 0) {
              clean = false;
              break;
            }
          }
          if (clean) isDeadPrefixTarget[t] = 1;
        }
        for (let xi = 0; xi < relExtraCallerTrees.length; xi++) {
          const ct = relExtraCallerTrees[xi];
          if (ct >= 0 && ct < prefixTreeCount) isDeadPrefixTarget[ct] = 0;
        }
        const outEdgeCounts = new Int32Array(prefixTreeCount);
        const snapCalleesTmp = new Int32Array(recEdgeLen);
        const snapFlagsTmp = new Uint8Array(recEdgeLen);
        const snapOwnersTmp = new Int32Array(recEdgeLen);
        let outEdgeLen = 0;
        const extIdToSlot = new Map<number, number>();
        const extNames: string[] = [];
        const extIsProg: number[] = [];
        const extRawIds: number[] = [];
        let nonLazyDefToKey: Map<Definition, string> | undefined;
        const getNonLazyKey = (def: Definition): string => {
          if (nonLazyDefToKey === undefined) {
            nonLazyDefToKey = new Map();
            const mapDefs = environment.definitions as Map<string, Definition> & {
              own?: ReadonlyMap<string, Definition>;
              layers?: readonly {
                readonly definitions: readonly Definition[];
                readonly suffix: string;
                readonly deleted: ReadonlySet<string> | undefined;
              }[];
            };
            if (mapDefs.own !== undefined && mapDefs.layers !== undefined) {
              for (const [k, d] of mapDefs.own) nonLazyDefToKey.set(d, k);
              for (let li = 0; li < mapDefs.layers.length; li++) {
                const layer = mapDefs.layers[li];
                if (getLazyDefinitionList(layer.definitions) !== undefined) continue;
                const lDefs = layer.definitions;
                const lSuffix = layer.suffix;
                const lDel = layer.deleted;
                for (let di = 0; di < lDefs.length; di++) {
                  const d = lDefs[di];
                  if (lDel !== undefined && lDel.has(d.name)) continue;
                  const k = lSuffix.length === 0 ? d.name : `${d.name}${lSuffix}`;
                  if (!nonLazyDefToKey.has(d)) nonLazyDefToKey.set(d, k);
                }
              }
            } else {
              for (const [k, d] of environment.definitions) nonLazyDefToKey.set(d, k);
            }
          }
          return nonLazyDefToKey.get(def) ?? def.name;
        };
        const sCode = directLazyStored.code;
        const sDefs = directLazyStored.definitionNodes;
        const sNames = sCode.names;
        const sTexts = sCode.texts;
        let readCursor = 0;
        for (let t = 0; t < prefixTreeCount; t++) {
          const c = recEdgeCounts![t];
          const treeOutStart = outEdgeLen;
          for (let k = 0; k < c; k++) {
            const ei = readCursor + k;
            const rawCallee = recCalleesBuf![ei];
            const pTree =
              rawCallee >= 0 && rawCallee < recIdToTree.length ? recIdToTree[rawCallee] : -1;
            let encodedCallee: number;
            if (pTree >= 0) {
              if (isDeadPrefixTarget[pTree] === 1) continue;
              encodedCallee = pTree;
            } else {
              let slot = extIdToSlot.get(rawCallee);
              if (slot === undefined) {
                slot = extNames.length;
                extIdToSlot.set(rawCallee, slot);
                const lazyTree =
                  rawCallee >= directLazyBase && rawCallee < directLazyEnd
                    ? ids.getLazyTreeAtId(rawCallee)
                    : -1;
                if (lazyTree >= 0) {
                  extNames.push(sTexts[sNames[sDefs[lazyTree]]]);
                  extIsProg.push(1);
                } else {
                  extNames.push(getNonLazyKey(definitions[rawCallee]));
                  extIsProg.push(0);
                }
                extRawIds.push(rawCallee);
              }
              encodedCallee = -(slot + 2);
            }
            const fl = recEdgeFlagsBuf![ei];
            const own = recOwnersBuf![ei];
            if (own !== -1) {
              let dup = false;
              for (let j = treeOutStart; j < outEdgeLen; j++) {
                if (
                  snapCalleesTmp[j] === encodedCallee &&
                  snapFlagsTmp[j] === fl &&
                  snapOwnersTmp[j] === own
                ) {
                  dup = true;
                  break;
                }
              }
              if (dup) continue;
            }
            snapCalleesTmp[outEdgeLen] = encodedCallee;
            snapFlagsTmp[outEdgeLen] = fl;
            snapOwnersTmp[outEdgeLen] = own;
            outEdgeLen++;
          }
          readCursor += c;
          outEdgeCounts[t] = outEdgeLen - treeOutStart;
        }
        let allExceptReady = true;
        for (let t = 0; t < prefixTreeCount; t++) {
          if ((recLocal![t * words] & HAS_EXCEPT_READY) === 0) {
            allExceptReady = false;
            break;
          }
        }
        const newSnap: FactsPrefixSnapshot = {
          prefixTreeCount,
          words,
          allExceptReady,
          local: recLocal!,
          localImpurity: recLocalImpurity!,
          edgeCounts: outEdgeCounts,
          letCounts: recLetCounts!,
          letStartOffsets: recLetStartOffsets!,
          callees: snapCalleesTmp.slice(0, outEdgeLen),
          edgeFlags: snapFlagsTmp.slice(0, outEdgeLen),
          owners: snapOwnersTmp.slice(0, outEdgeLen),
          letParents: recLetParentsBuf!.slice(0, recLetLen),
          letEffects: recLetEffectsBuf!.slice(0, recLetLen),
          extNames,
          extIsProgramCode: new Uint8Array(extIsProg),
          relExtraCallerTrees,
          extraTargetSlots,
          extraTargetNames,
        };
        saveFactsPrefixSnapshot(factsPrefixCacheKey, newSnap);
        savedFactsSnap = newSnap;
        savedFactsTreeIds = activePrefixTreeIds;
        savedFactsExtIds = Int32Array.from(extRawIds);
      }
    }
    edgeStarts[definitions.length] = edgeCount;
    const callees = calleesBuf.subarray(0, edgeCount);
    const edgeFlags = edgeFlagsBuf.subarray(0, edgeCount);
    const owners = ownersBuf.subarray(0, edgeCount);
    if (onLocalFacts !== undefined) {
      onLocalFacts({
        rows: shareNumbers(Uint32Array, local),
        edgeStarts: shareNumbers(Int32Array, edgeStarts),
        callees: shareNumbers(Int32Array, callees),
        edgeFlags: shareNumbers(Uint8Array, edgeFlags),
        owners: shareNumbers(Int32Array, owners),
        letStarts: shareNumbers(Int32Array, letFirsts),
        letParents: shareNumbers(Int32Array, lets.parents),
        letEffects: shareNumbers(Uint32Array, lets.effects),
      });
    }
    return { edgeStarts, callees, edgeFlags, owners };
  };
  const readLocalEdges = (read: LocalFacts) => {
    local.set(read.rows);
    for (let id = 0; id < definitions.length; id++) {
      localImpurity[id] = local[id * words] & PURITY_MASK;
    }
    return read;
  };
  let localEdges = shared === undefined ? collectLocalEdges() : readLocalEdges(shared);
  const definitionCount = definitions.length;
  const zeroArityBits = new Uint32Array((definitionCount + 31) >>> 5);
  const lazyStoredForArity = lazyGroupRef?.stored;
  const lazyDefNodesForArity = lazyStoredForArity?.definitionNodes;
  const lazyCountsForArity = lazyStoredForArity?.code.counts;
  for (let id = 0; id < definitionCount; id++) {
    if (
      lazyDefNodesForArity !== undefined &&
      lazyCountsForArity !== undefined &&
      id >= lazyBaseRef &&
      id < lazyEndRef
    ) {
      const tree = ids.getLazyTreeAtId(id);
      if (tree >= 0) {
        if (lazyCountsForArity[lazyDefNodesForArity[tree]] === 1) {
          zeroArityBits[id >>> 5] |= 1 << (id & 31);
        }
        continue;
      }
    }
    const def = getDef(id);
    if (def.kind === "Operator" && def.params.length === 0) {
      zeroArityBits[id >>> 5] |= 1 << (id & 31);
    }
  }
  const queueCapacity = definitionCount + 1;
  const workQueue = new Int32Array(queueCapacity);
  const inQueueBits = new Uint32Array((definitionCount + 31) >>> 5);
  const solveGraph = (curLocalEdges: typeof localEdges, useFastFp: boolean, usePackFp: boolean) => {
    const edgeStarts = curLocalEdges.edgeStarts;
    const callees = curLocalEdges.callees;
    const edgeFlags = curLocalEdges.edgeFlags;
    const owners = curLocalEdges.owners;
    const edgeCount = callees.length;
    const reverseCounts = new Int32Array(definitionCount);
    const seenStamp = new Int32Array(definitionCount);
    seenStamp.fill(-1);
    const keepEdgeBits = new Uint32Array((edgeCount + 31) >>> 5);
    const fpRangeCount = useFastFp ? fastFixedPointRanges.length : 0;
    const pkRangeCount = usePackFp ? packClusterRanges.length : 0;
    let fpCur = 0;
    let pkCur = 0;
    for (let caller = 0; caller < definitionCount; caller++) {
      if (fpCur < fpRangeCount) {
        while (fpCur < fpRangeCount && fastFixedPointRanges[fpCur].end <= caller) fpCur++;
        if (fpCur < fpRangeCount && caller === fastFixedPointRanges[fpCur].start) {
          caller = fastFixedPointRanges[fpCur].end - 1;
          fpCur++;
          continue;
        }
      }
      while (pkCur < pkRangeCount && packClusterRanges[pkCur].end <= caller) pkCur++;
      if (pkCur < pkRangeCount && caller === packClusterRanges[pkCur].start) {
        caller = packClusterRanges[pkCur].end - 1;
        pkCur++;
        continue;
      }
      const start = edgeStarts[caller];
      const end = edgeStarts[caller + 1];
      if (start === end) continue;
      const callerKey = caller << 4;
      for (let edge = start; edge < end; edge++) {
        const target = callees[edge];
        if (target < 0) continue;
        const stamped = callerKey | edgeFlags[edge];
        if (seenStamp[target] === stamped) continue;
        seenStamp[target] = stamped;
        keepEdgeBits[edge >>> 5] |= 1 << (edge & 31);
        reverseCounts[target]++;
      }
    }
    const reverseStarts = new Int32Array(definitionCount + 1);
    const activePrefixIds: number[] = [];
    fpCur = 0;
    for (let id = 0; id < definitionCount; id++) {
      const cnt = reverseCounts[id];
      if (cnt !== 0 && fpRangeCount > 0) {
        while (fpCur < fpRangeCount && fastFixedPointRanges[fpCur].end <= id) fpCur++;
        if (fpCur < fpRangeCount && id >= fastFixedPointRanges[fpCur].start) {
          activePrefixIds.push(id);
        }
      }
      reverseStarts[id + 1] = reverseStarts[id] + cnt;
      reverseCounts[id] = reverseStarts[id];
    }
    const fpFinal = useFastFp ? fastFixedPointSnap?.finalState : undefined;
    const fpTreeIds = useFastFp ? fastFixedPointTreeIds : undefined;
    const fpExtIds = useFastFp ? fastFixedPointResolvedExt : undefined;
    const pkSnap = usePackFp ? packClusterSnap : undefined;
    const pkIds = usePackFp ? packClusterIds : undefined;
    const pkExtIds = usePackFp ? packClusterExtIds : undefined;
    const activeClusterCs: number[] = [];
    if (usePackFp && pkIds !== undefined) {
      const activeCSeen = new Uint8Array(pkIds.length);
      for (let c = 0; c < pkIds.length; c++) {
        const id = pkIds[c];
        if (reverseStarts[id] !== reverseStarts[id + 1]) {
          activeCSeen[c] = 1;
          activeClusterCs.push(c);
        }
      }
      if (pkExtIds !== undefined) {
        for (let ei = 0; ei < pkExtIds.length; ei++) {
          const extId = pkExtIds[ei];
          for (let ri = 0; ri < pkRangeCount; ri++) {
            const r = packClusterRanges[ri];
            if (extId >= r.start && extId < r.end) {
              const c = r.offset + (extId - r.start);
              if (activeCSeen[c] === 0) {
                activeCSeen[c] = 1;
                activeClusterCs.push(c);
              }
              break;
            }
          }
        }
      }
      if (useFastFp && fpExtIds !== undefined) {
        for (let ei = 0; ei < fpExtIds.length; ei++) {
          const extId = fpExtIds[ei];
          for (let ri = 0; ri < pkRangeCount; ri++) {
            const r = packClusterRanges[ri];
            if (extId >= r.start && extId < r.end) {
              const c = r.offset + (extId - r.start);
              if (activeCSeen[c] === 0) {
                activeCSeen[c] = 1;
                activeClusterCs.push(c);
              }
              break;
            }
          }
        }
      }
    }
    const reverseTotal = reverseStarts[definitionCount];
    const reverseCallers = new Int32Array(reverseTotal);
    const reverseFlags = new Uint8Array(reverseTotal);
    fpCur = 0;
    pkCur = 0;
    for (let caller = 0; caller < definitionCount; caller++) {
      if (fpCur < fpRangeCount) {
        while (fpCur < fpRangeCount && fastFixedPointRanges[fpCur].end <= caller) fpCur++;
        if (fpCur < fpRangeCount && caller === fastFixedPointRanges[fpCur].start) {
          caller = fastFixedPointRanges[fpCur].end - 1;
          fpCur++;
          continue;
        }
      }
      while (pkCur < pkRangeCount && packClusterRanges[pkCur].end <= caller) pkCur++;
      if (pkCur < pkRangeCount && caller === packClusterRanges[pkCur].start) {
        caller = packClusterRanges[pkCur].end - 1;
        pkCur++;
        continue;
      }
      const start = edgeStarts[caller];
      const end = edgeStarts[caller + 1];
      if (start === end) continue;
      for (let edge = start; edge < end; edge++) {
        if ((keepEdgeBits[edge >>> 5] & (1 << (edge & 31))) === 0) continue;
        const target = callees[edge];
        const position = reverseCounts[target]++;
        reverseCallers[position] = caller;
        reverseFlags[position] = edgeFlags[edge];
      }
    }
    const useAnySkip = useFastFp || usePackFp;
    let fpOk =
      (!useFastFp ||
        (fpFinal !== undefined && fpTreeIds !== undefined && fpExtIds !== undefined)) &&
      (!usePackFp || (pkSnap !== undefined && pkIds !== undefined && pkExtIds !== undefined));
    if (fpOk && useFastFp && fpFinal !== undefined && fpExtIds !== undefined) {
      for (let ei = 0; ei < fpExtIds.length; ei++) {
        const extId = fpExtIds[ei];
        const extZero = (zeroArityBits[extId >>> 5] & (1 << (extId & 31))) !== 0 ? 1 : 0;
        if (extZero !== fpFinal.extZeroArity[ei]) {
          fpOk = false;
          break;
        }
      }
    }
    if (fpOk && usePackFp && pkSnap !== undefined && pkExtIds !== undefined) {
      for (let ei = 0; ei < pkExtIds.length; ei++) {
        const extId = pkExtIds[ei];
        const extZero = (zeroArityBits[extId >>> 5] & (1 << (extId & 31))) !== 0 ? 1 : 0;
        if (extZero !== pkSnap.extZeroArity[ei]) {
          fpOk = false;
          break;
        }
      }
    }
    const closeSingleWordReverse = (
      source: Uint32Array,
      stride: number,
      mask: number,
      requiredFlags: number,
      forbiddenFlags: number,
      fpSeed: Uint32Array | undefined,
      fpSeedStride: number,
      fpExtExpected: Uint32Array | undefined,
      fpExtStride: number,
      fpNonZeroTrees: Int32Array | undefined,
      pkIntSeed: Uint32Array | undefined,
      pkIntNz: Int32Array | undefined,
      pkFinalSeed: Uint32Array | undefined,
      pkFinalNz: Int32Array | undefined,
      pkExtExpected: Uint32Array | undefined,
      pkStride: number,
      pkHookMask: Uint32Array | undefined,
    ) => {
      const closed = new Uint32Array(definitionCount);
      const drainQueue = (headInit: number, tailInit: number) => {
        let head = headInit;
        let tail = tailInit;
        while (head !== tail) {
          const callee = workQueue[head++];
          if (head === queueCapacity) head = 0;
          inQueueBits[callee >>> 5] &= ~(1 << (callee & 31));
          const bits = closed[callee];
          const start = reverseStarts[callee];
          const end = reverseStarts[callee + 1];
          for (let edge = start; edge < end; edge++) {
            const flags = reverseFlags[edge];
            if ((flags & forbiddenFlags) !== 0 || (flags & requiredFlags) !== requiredFlags)
              continue;
            const caller = reverseCallers[edge];
            const previous = closed[caller];
            const next = previous | bits;
            if (next !== previous) {
              closed[caller] = next;
              if (reverseStarts[caller] !== reverseStarts[caller + 1]) {
                const wordIndex = caller >>> 5;
                const bit = 1 << (caller & 31);
                if ((inQueueBits[wordIndex] & bit) === 0) {
                  inQueueBits[wordIndex] |= bit;
                  workQueue[tail++] = caller;
                  if (tail === queueCapacity) tail = 0;
                }
              }
            }
          }
        }
      };
      let tail = 0;
      const useRangeSkip = fpOk && useFastFp && fpSeed !== undefined && fpRangeCount > 0;
      const usePkSkip = fpOk && usePackFp && pkFinalSeed !== undefined && pkRangeCount > 0;
      let fpi = 0;
      let pki = 0;
      for (let id = 0; id < definitionCount; id++) {
        if (useRangeSkip) {
          while (fpi < fpRangeCount && fastFixedPointRanges[fpi].end <= id) fpi++;
          if (fpi < fpRangeCount && id === fastFixedPointRanges[fpi].start) {
            id = fastFixedPointRanges[fpi].end - 1;
            fpi++;
            continue;
          }
        }
        if (usePkSkip) {
          while (pki < pkRangeCount && packClusterRanges[pki].end <= id) pki++;
          if (pki < pkRangeCount && id === packClusterRanges[pki].start) {
            id = packClusterRanges[pki].end - 1;
            pki++;
            continue;
          }
        }
        const bits = source[id * stride] & mask;
        if (bits !== 0) {
          closed[id] = bits;
          if (reverseStarts[id] !== reverseStarts[id + 1]) {
            inQueueBits[id >>> 5] |= 1 << (id & 31);
            workQueue[tail++] = id;
          }
        }
      }
      if (useRangeSkip) {
        for (let ai = 0; ai < activePrefixIds.length; ai++) {
          const id = activePrefixIds[ai];
          const bits = source[id * stride] & mask;
          if (bits !== 0) {
            closed[id] = bits;
            inQueueBits[id >>> 5] |= 1 << (id & 31);
            workQueue[tail++] = id;
          }
        }
      }
      if (usePkSkip && pkIds !== undefined && pkIntSeed !== undefined && pkIntNz !== undefined) {
        for (let ni = 0; ni < pkIntNz.length; ni++) {
          const c = pkIntNz[ni];
          const id = pkIds[c];
          const bits = pkIntSeed[c * pkStride] & mask;
          if (bits !== 0) {
            closed[id] |= bits;
            if (reverseStarts[id] !== reverseStarts[id + 1]) {
              const wordIndex = id >>> 5;
              const bit = 1 << (id & 31);
              if ((inQueueBits[wordIndex] & bit) === 0) {
                inQueueBits[wordIndex] |= bit;
                workQueue[tail++] = id;
              }
            }
          }
        }
      }
      drainQueue(0, tail);
      if (
        fpOk &&
        usePackFp &&
        pkSnap !== undefined &&
        pkIds !== undefined &&
        pkExtIds !== undefined &&
        pkHookMask !== undefined &&
        activeClusterCs.length > 0
      ) {
        const mw = pkSnap.hookMaskWords;
        const eCount = pkExtIds.length;
        const prevHookBits = new Uint32Array(eCount);
        const changedMask = new Uint32Array(mw);
        for (let pass = 0; pass < 4; pass++) {
          changedMask.fill(0);
          let anyChanged = false;
          for (let ei = 0; ei < eCount; ei++) {
            const hb = closed[pkExtIds[ei]];
            if (hb !== prevHookBits[ei]) {
              prevHookBits[ei] = hb;
              changedMask[ei >>> 5] |= 1 << (ei & 31);
              anyChanged = true;
            }
          }
          if (!anyChanged) break;
          let propTail = 0;
          for (let ai = 0; ai < activeClusterCs.length; ai++) {
            const c = activeClusterCs[ai];
            const id = pkIds[c];
            let addBits = 0;
            const mBase = c * mw;
            for (let w = 0; w < mw; w++) {
              let m = pkHookMask[mBase + w] & changedMask[w];
              while (m !== 0) {
                const lsb = m & -m;
                const ei = (w << 5) + (31 - Math.clz32(lsb));
                addBits |= prevHookBits[ei];
                m ^= lsb;
              }
            }
            if (addBits !== 0) {
              const prev = closed[id];
              const next = prev | addBits;
              if (next !== prev) {
                closed[id] = next;
                if (reverseStarts[id] !== reverseStarts[id + 1]) {
                  const wordIndex = id >>> 5;
                  const bit = 1 << (id & 31);
                  if ((inQueueBits[wordIndex] & bit) === 0) {
                    inQueueBits[wordIndex] |= bit;
                    workQueue[propTail++] = id;
                  }
                }
              }
            }
          }
          if (propTail === 0) break;
          drainQueue(0, propTail);
        }
      }
      if (fpOk && useAnySkip) {
        const checkExt = (extIds: Int32Array, expected: Uint32Array, extStride: number) => {
          for (let ei = 0; ei < extIds.length; ei++) {
            if (closed[extIds[ei]] !== (expected[ei * extStride] & mask)) return false;
          }
          return true;
        };
        const seedAndDrain = (
          nodeIds: Int32Array,
          seedArr: Uint32Array,
          seedStride: number,
          nzArr: Int32Array | undefined,
        ) => {
          let seedTail = 0;
          if (nzArr !== undefined) {
            for (let ni = 0; ni < nzArr.length; ni++) {
              const t = nzArr[ni];
              const id = nodeIds[t];
              const bits = seedArr[t * seedStride] & mask;
              if ((closed[id] & bits) !== bits) {
                closed[id] |= bits;
                if (reverseStarts[id] !== reverseStarts[id + 1]) {
                  inQueueBits[id >>> 5] |= 1 << (id & 31);
                  workQueue[seedTail++] = id;
                }
              }
            }
          } else {
            for (let t = 0; t < nodeIds.length; t++) {
              const id = nodeIds[t];
              const bits = seedArr[t * seedStride] & mask;
              if (bits !== 0 && (closed[id] & bits) !== bits) {
                closed[id] |= bits;
                if (reverseStarts[id] !== reverseStarts[id + 1]) {
                  inQueueBits[id >>> 5] |= 1 << (id & 31);
                  workQueue[seedTail++] = id;
                }
              }
            }
          }
          if (seedTail > 0) drainQueue(0, seedTail);
        };
        const hasFp =
          useFastFp &&
          fpSeed !== undefined &&
          fpTreeIds !== undefined &&
          fpExtIds !== undefined &&
          fpExtExpected !== undefined;
        const hasPk =
          usePackFp &&
          pkFinalSeed !== undefined &&
          pkIds !== undefined &&
          pkExtIds !== undefined &&
          pkExtExpected !== undefined;
        if (hasPk && hasFp) {
          if (checkExt(pkExtIds, pkExtExpected, pkStride)) {
            seedAndDrain(pkIds, pkFinalSeed, pkStride, pkFinalNz);
            if (!checkExt(fpExtIds, fpExtExpected, fpExtStride)) {
              fpOk = false;
              return closed;
            }
            seedAndDrain(fpTreeIds, fpSeed, fpSeedStride, fpNonZeroTrees);
          } else if (checkExt(fpExtIds, fpExtExpected, fpExtStride)) {
            seedAndDrain(fpTreeIds, fpSeed, fpSeedStride, fpNonZeroTrees);
            if (!checkExt(pkExtIds, pkExtExpected, pkStride)) {
              fpOk = false;
              return closed;
            }
            seedAndDrain(pkIds, pkFinalSeed, pkStride, pkFinalNz);
          } else {
            fpOk = false;
            return closed;
          }
          if (
            !checkExt(pkExtIds, pkExtExpected, pkStride) ||
            !checkExt(fpExtIds, fpExtExpected, fpExtStride)
          ) {
            fpOk = false;
            return closed;
          }
        } else if (hasPk) {
          if (!checkExt(pkExtIds, pkExtExpected, pkStride)) {
            fpOk = false;
            return closed;
          }
          seedAndDrain(pkIds, pkFinalSeed, pkStride, pkFinalNz);
          if (!checkExt(pkExtIds, pkExtExpected, pkStride)) {
            fpOk = false;
            return closed;
          }
        } else if (hasFp) {
          if (!checkExt(fpExtIds, fpExtExpected, fpExtStride)) {
            fpOk = false;
            return closed;
          }
          seedAndDrain(fpTreeIds, fpSeed, fpSeedStride, fpNonZeroTrees);
          if (!checkExt(fpExtIds, fpExtExpected, fpExtStride)) {
            fpOk = false;
            return closed;
          }
        }
      }
      return closed;
    };
    let reads = local.slice();
    const runReadsBfs = (headInit: number, tailInit: number) => {
      let head = headInit;
      let tail = tailInit;
      const popBudget = definitionCount * 4 + 1024;
      let pops = 0;
      let isBudgetExceeded = false;
      while (head !== tail) {
        if (++pops > popBudget) {
          isBudgetExceeded = true;
          inQueueBits.fill(0);
          break;
        }
        const callee = workQueue[head++];
        if (head === queueCapacity) head = 0;
        inQueueBits[callee >>> 5] &= ~(1 << (callee & 31));
        const calleeBase = callee * words;
        const calleeBits0 = reads[calleeBase] & READ_MASK;
        const start = reverseStarts[callee];
        const end = reverseStarts[callee + 1];
        if (words === 2) {
          const calleeBits1 = reads[calleeBase + 1];
          for (let edge = start; edge < end; edge++) {
            if ((reverseFlags[edge] & OVERRIDDEN_EDGE) !== 0) continue;
            const caller = reverseCallers[edge];
            const callerBase = caller * 2;
            const prev0 = reads[callerBase];
            const next0 = prev0 | calleeBits0;
            const prev1 = reads[callerBase + 1];
            const next1 = prev1 | calleeBits1;
            if (next0 !== prev0 || next1 !== prev1) {
              reads[callerBase] = next0;
              reads[callerBase + 1] = next1;
              if (reverseStarts[caller] !== reverseStarts[caller + 1]) {
                const wordIndex = caller >>> 5;
                const bit = 1 << (caller & 31);
                if ((inQueueBits[wordIndex] & bit) === 0) {
                  inQueueBits[wordIndex] |= bit;
                  workQueue[tail++] = caller;
                  if (tail === queueCapacity) tail = 0;
                }
              }
            }
          }
        } else {
          for (let edge = start; edge < end; edge++) {
            if ((reverseFlags[edge] & OVERRIDDEN_EDGE) !== 0) continue;
            const caller = reverseCallers[edge];
            const callerBase = caller * words;
            const prev0 = reads[callerBase];
            const next0 = prev0 | calleeBits0;
            let hasChanged = next0 !== prev0;
            if (hasChanged) reads[callerBase] = next0;
            for (let word = 1; word < words; word++) {
              const prevWord = reads[callerBase + word];
              const nextWord = prevWord | reads[calleeBase + word];
              if (nextWord !== prevWord) {
                reads[callerBase + word] = nextWord;
                hasChanged = true;
              }
            }
            if (hasChanged && reverseStarts[caller] !== reverseStarts[caller + 1]) {
              const wordIndex = caller >>> 5;
              const bit = 1 << (caller & 31);
              if ((inQueueBits[wordIndex] & bit) === 0) {
                inQueueBits[wordIndex] |= bit;
                workQueue[tail++] = caller;
                if (tail === queueCapacity) tail = 0;
              }
            }
          }
        }
      }
      return isBudgetExceeded;
    };
    if (!useAnySkip || fpOk) {
      let tail = 0;
      const useReadsSkip = fpOk && useFastFp && fpRangeCount > 0;
      const useReadsPkSkip = fpOk && usePackFp && pkRangeCount > 0;
      let fpi = 0;
      let pki = 0;
      if (words === 2) {
        for (let id = 0; id < definitionCount; id++) {
          if (useReadsSkip) {
            while (fpi < fpRangeCount && fastFixedPointRanges[fpi].end <= id) fpi++;
            if (fpi < fpRangeCount && id === fastFixedPointRanges[fpi].start) {
              id = fastFixedPointRanges[fpi].end - 1;
              fpi++;
              continue;
            }
          }
          if (useReadsPkSkip) {
            while (pki < pkRangeCount && packClusterRanges[pki].end <= id) pki++;
            if (pki < pkRangeCount && id === packClusterRanges[pki].start) {
              id = packClusterRanges[pki].end - 1;
              pki++;
              continue;
            }
          }
          if (reverseStarts[id] === reverseStarts[id + 1]) continue;
          const base = id * 2;
          if ((reads[base] & READ_MASK) !== 0 || reads[base + 1] !== 0) {
            inQueueBits[id >>> 5] |= 1 << (id & 31);
            workQueue[tail++] = id;
          }
        }
        if (useReadsSkip) {
          for (let ai = 0; ai < activePrefixIds.length; ai++) {
            const id = activePrefixIds[ai];
            const base = id * 2;
            if ((reads[base] & READ_MASK) !== 0 || reads[base + 1] !== 0) {
              inQueueBits[id >>> 5] |= 1 << (id & 31);
              workQueue[tail++] = id;
            }
          }
        }
      } else {
        for (let id = 0; id < definitionCount; id++) {
          if (useReadsSkip) {
            while (fpi < fpRangeCount && fastFixedPointRanges[fpi].end <= id) fpi++;
            if (fpi < fpRangeCount && id === fastFixedPointRanges[fpi].start) {
              id = fastFixedPointRanges[fpi].end - 1;
              fpi++;
              continue;
            }
          }
          if (useReadsPkSkip) {
            while (pki < pkRangeCount && packClusterRanges[pki].end <= id) pki++;
            if (pki < pkRangeCount && id === packClusterRanges[pki].start) {
              id = packClusterRanges[pki].end - 1;
              pki++;
              continue;
            }
          }
          if (reverseStarts[id] === reverseStarts[id + 1]) continue;
          const base = id * words;
          let isSeed = (reads[base] & READ_MASK) !== 0;
          for (let word = 1; !isSeed && word < words; word++) {
            if (reads[base + word] !== 0) isSeed = true;
          }
          if (isSeed) {
            inQueueBits[id >>> 5] |= 1 << (id & 31);
            workQueue[tail++] = id;
          }
        }
        if (useReadsSkip) {
          for (let ai = 0; ai < activePrefixIds.length; ai++) {
            const id = activePrefixIds[ai];
            const base = id * words;
            let isSeed = (reads[base] & READ_MASK) !== 0;
            for (let word = 1; !isSeed && word < words; word++) {
              if (reads[base + word] !== 0) isSeed = true;
            }
            if (isSeed) {
              inQueueBits[id >>> 5] |= 1 << (id & 31);
              workQueue[tail++] = id;
            }
          }
        }
      }
      if (useReadsPkSkip && pkSnap !== undefined && pkIds !== undefined) {
        const pkIntRows = pkSnap.intRows;
        const pkIntNz = pkSnap.intNzReads;
        for (let ni = 0; ni < pkIntNz.length; ni++) {
          const c = pkIntNz[ni];
          const id = pkIds[c];
          const dst = id * words;
          const src = c * words;
          reads[dst] |= pkIntRows[src] & READ_MASK;
          for (let wi = 1; wi < words; wi++) reads[dst + wi] |= pkIntRows[src + wi];
          if (reverseStarts[id] !== reverseStarts[id + 1]) {
            const wordIndex = id >>> 5;
            const bit = 1 << (id & 31);
            if ((inQueueBits[wordIndex] & bit) === 0) {
              inQueueBits[wordIndex] |= bit;
              workQueue[tail++] = id;
            }
          }
        }
      }
      let isBudgetExceeded = runReadsBfs(0, tail);
      if (
        !isBudgetExceeded &&
        fpOk &&
        usePackFp &&
        pkSnap !== undefined &&
        pkIds !== undefined &&
        pkExtIds !== undefined &&
        activeClusterCs.length > 0
      ) {
        const mw = pkSnap.hookMaskWords;
        const eCount = pkExtIds.length;
        const pkHookMask = pkSnap.hookMaskPlain;
        const prevHookRows = new Uint32Array(eCount * words);
        const changedMask = new Uint32Array(mw);
        for (let pass = 0; pass < 4 && !isBudgetExceeded; pass++) {
          changedMask.fill(0);
          let anyChanged = false;
          for (let ei = 0; ei < eCount; ei++) {
            const hBase = pkExtIds[ei] * words;
            const pBase = ei * words;
            const h0 = reads[hBase] & READ_MASK;
            let diff = h0 !== prevHookRows[pBase];
            if (diff) prevHookRows[pBase] = h0;
            for (let wi = 1; wi < words; wi++) {
              const hw = reads[hBase + wi];
              if (hw !== prevHookRows[pBase + wi]) {
                prevHookRows[pBase + wi] = hw;
                diff = true;
              }
            }
            if (diff) {
              changedMask[ei >>> 5] |= 1 << (ei & 31);
              anyChanged = true;
            }
          }
          if (!anyChanged) break;
          let propTail = 0;
          for (let ai = 0; ai < activeClusterCs.length; ai++) {
            const c = activeClusterCs[ai];
            const id = pkIds[c];
            const dst = id * words;
            const mBase = c * mw;
            let ch = false;
            for (let w = 0; w < mw; w++) {
              let m = pkHookMask[mBase + w] & changedMask[w];
              while (m !== 0) {
                const lsb = m & -m;
                const ei = (w << 5) + (31 - Math.clz32(lsb));
                const pBase = ei * words;
                const prev0 = reads[dst];
                const next0 = prev0 | prevHookRows[pBase];
                if (next0 !== prev0) {
                  reads[dst] = next0;
                  ch = true;
                }
                for (let wi = 1; wi < words; wi++) {
                  const pw = reads[dst + wi];
                  const nw = pw | prevHookRows[pBase + wi];
                  if (nw !== pw) {
                    reads[dst + wi] = nw;
                    ch = true;
                  }
                }
                m ^= lsb;
              }
            }
            if (ch && reverseStarts[id] !== reverseStarts[id + 1]) {
              const wordIndex = id >>> 5;
              const bit = 1 << (id & 31);
              if ((inQueueBits[wordIndex] & bit) === 0) {
                inQueueBits[wordIndex] |= bit;
                workQueue[propTail++] = id;
              }
            }
          }
          if (propTail === 0) break;
          isBudgetExceeded = runReadsBfs(0, propTail);
        }
      }
      if (isBudgetExceeded) {
        if (useAnySkip) {
          fpOk = false;
        } else {
          const readStarts = new Int32Array(definitionCount + 1);
          const readTargets = new Int32Array(edgeCount);
          let readOut = 0;
          for (let id = 0; id < definitionCount; id++) {
            readStarts[id] = readOut;
            const end = edgeStarts[id + 1];
            for (let edge = edgeStarts[id]; edge < end; edge++) {
              if ((edgeFlags[edge] & OVERRIDDEN_EDGE) === 0) {
                readTargets[readOut++] = callees[edge];
              }
            }
          }
          readStarts[definitionCount] = readOut;
          const readEdges: EdgeLists = {
            starts: readStarts,
            targets: readTargets.subarray(0, readOut),
          };
          reads = closeMultiWord(local, words, readEdges, computeSccOrder(readEdges), READ_MASK);
        }
      } else if (fpOk && useAnySkip) {
        const checkReadsExt = (extIds: Int32Array, expectedRows: Uint32Array) => {
          for (let ei = 0; ei < extIds.length; ei++) {
            const dst = extIds[ei] * words;
            const src = ei * words;
            if ((reads[dst] & READ_MASK) !== (expectedRows[src] & READ_MASK)) return false;
            for (let wi = 1; wi < words; wi++) {
              if (reads[dst + wi] !== expectedRows[src + wi]) return false;
            }
          }
          return true;
        };
        const seedReadsAndDrain = (
          nodeIds: Int32Array,
          seedRows: Uint32Array,
          nzArr: Int32Array,
        ) => {
          let seedTail = 0;
          for (let ni = 0; ni < nzArr.length; ni++) {
            const t = nzArr[ni];
            const id = nodeIds[t];
            const dst = id * words;
            const src = t * words;
            const prev0 = reads[dst];
            const next0 = prev0 | (seedRows[src] & READ_MASK);
            let changed = next0 !== prev0;
            if (changed) reads[dst] = next0;
            for (let wi = 1; wi < words; wi++) {
              const prevW = reads[dst + wi];
              const nextW = prevW | seedRows[src + wi];
              if (nextW !== prevW) {
                reads[dst + wi] = nextW;
                changed = true;
              }
            }
            if (changed && reverseStarts[id] !== reverseStarts[id + 1]) {
              inQueueBits[id >>> 5] |= 1 << (id & 31);
              workQueue[seedTail++] = id;
            }
          }
          if (seedTail > 0 && runReadsBfs(0, seedTail)) return false;
          return true;
        };
        const hasFp =
          useFastFp && fpFinal !== undefined && fpTreeIds !== undefined && fpExtIds !== undefined;
        const hasPk =
          usePackFp && pkSnap !== undefined && pkIds !== undefined && pkExtIds !== undefined;
        if (hasPk && hasFp) {
          if (checkReadsExt(pkExtIds, pkSnap.finalExtRows)) {
            if (
              !seedReadsAndDrain(pkIds, pkSnap.finalRows, pkSnap.nzReads) ||
              !checkReadsExt(fpExtIds, fpFinal.extRows) ||
              !seedReadsAndDrain(fpTreeIds, fpFinal.rows, fpFinal.nzReads)
            ) {
              fpOk = false;
            }
          } else if (checkReadsExt(fpExtIds, fpFinal.extRows)) {
            if (
              !seedReadsAndDrain(fpTreeIds, fpFinal.rows, fpFinal.nzReads) ||
              !checkReadsExt(pkExtIds, pkSnap.finalExtRows) ||
              !seedReadsAndDrain(pkIds, pkSnap.finalRows, pkSnap.nzReads)
            ) {
              fpOk = false;
            }
          } else {
            fpOk = false;
          }
          if (
            fpOk &&
            (!checkReadsExt(pkExtIds, pkSnap.finalExtRows) ||
              !checkReadsExt(fpExtIds, fpFinal.extRows))
          ) {
            fpOk = false;
          }
        } else if (hasPk) {
          if (
            !checkReadsExt(pkExtIds, pkSnap.finalExtRows) ||
            !seedReadsAndDrain(pkIds, pkSnap.finalRows, pkSnap.nzReads) ||
            !checkReadsExt(pkExtIds, pkSnap.finalExtRows)
          ) {
            fpOk = false;
          }
        } else if (hasFp) {
          if (
            !checkReadsExt(fpExtIds, fpFinal.extRows) ||
            !seedReadsAndDrain(fpTreeIds, fpFinal.rows, fpFinal.nzReads) ||
            !checkReadsExt(fpExtIds, fpFinal.extRows)
          ) {
            fpOk = false;
          }
        }
      }
    }
    if (useAnySkip && !fpOk) {
      return {
        fpValid: false,
        rows: reads,
        effects: new Uint32Array(0),
        closedShown: localImpurity,
        hasTlcEval: false,
        hasEffectful: false,
        reverseStarts,
        reverseCallers,
        callees,
        edgeFlags,
        owners,
      };
    }
    const levels = closeSingleWordReverse(
      local,
      words,
      TEMPORAL_LEVEL_FLAGS,
      LEVEL_EDGE,
      OVERRIDDEN_EDGE,
      fpFinal?.rows,
      words,
      fpFinal?.extRows,
      words,
      fpFinal?.nzLevels,
      pkSnap?.intRows,
      pkSnap?.intNzLevels,
      pkSnap?.finalRows,
      pkSnap?.nzLevels,
      pkSnap?.finalExtRows,
      words,
      pkSnap?.hookMaskLevels,
    );
    const startup =
      useAnySkip && !fpOk
        ? new Uint32Array(0)
        : closeSingleWordReverse(
            local,
            words,
            ABOVE_CONSTANT_BOUND,
            BOUND_EDGE,
            OVERRIDDEN_EDGE,
            fpFinal?.rows,
            words,
            fpFinal?.extRows,
            words,
            fpFinal?.nzStartup,
            pkSnap?.intRows,
            pkSnap?.intNzStartup,
            pkSnap?.finalRows,
            pkSnap?.nzStartup,
            pkSnap?.finalExtRows,
            words,
            pkSnap?.hookMaskStartup,
          );
    const closedShown =
      useAnySkip && !fpOk
        ? localImpurity
        : environment.substitutions.size > 0
          ? closeSingleWordReverse(
              localImpurity,
              1,
              SHOWN_MASK,
              0,
              OVERRIDDEN_EDGE,
              fpFinal?.closedShown,
              1,
              fpFinal?.extClosedShown,
              1,
              fpFinal?.nzClosedShown,
              pkSnap?.intClosedShown,
              pkSnap?.intNzClosedShown,
              pkSnap?.finalClosedShown,
              pkSnap?.nzClosedShown,
              pkSnap?.finalExtClosedShown,
              1,
              pkSnap?.hookMaskPlain,
            )
          : localImpurity;
    const effects =
      useAnySkip && !fpOk
        ? new Uint32Array(0)
        : closeSingleWordReverse(
            localImpurity,
            1,
            EFFECT_MASK,
            0,
            OVERRIDDEN_EDGE,
            fpFinal?.effects,
            1,
            fpFinal?.extEffects,
            1,
            fpFinal?.nzEffects,
            pkSnap?.intEffects,
            pkSnap?.intNzEffects,
            pkSnap?.finalEffects,
            pkSnap?.nzEffects,
            pkSnap?.finalExtEffects,
            1,
            pkSnap?.hookMaskPlain,
          );
    if (useAnySkip && !fpOk) {
      return {
        fpValid: false,
        rows: reads,
        effects,
        closedShown,
        hasTlcEval: false,
        hasEffectful: false,
        reverseStarts,
        reverseCallers,
        callees,
        edgeFlags,
        owners,
      };
    }
    const purity = new Uint32Array(definitionCount);
    {
      const drainPurity = (tailInit: number) => {
        let head = 0;
        let tail = tailInit;
        while (head !== tail) {
          const callee = workQueue[head++];
          if (head === queueCapacity) head = 0;
          inQueueBits[callee >>> 5] &= ~(1 << (callee & 31));
          const calleeFlags = reads[callee * words] | startup[callee];
          const isOnce =
            (calleeFlags & STARTUP_MASK) === 0 &&
            (zeroArityBits[callee >>> 5] & (1 << (callee & 31))) !== 0;
          const isShownSubst = isOnce && (closedShown[callee] & SHOWN_MASK) !== 0;
          if (isOnce && !isShownSubst) continue;
          const bits = purity[callee];
          const start = reverseStarts[callee];
          const end = reverseStarts[callee + 1];
          for (let edge = start; edge < end; edge++) {
            if (isOnce && (reverseFlags[edge] & SUBSTITUTE_EDGE) === 0) continue;
            const caller = reverseCallers[edge];
            const previous = purity[caller];
            const next = previous | bits;
            if (next !== previous) {
              purity[caller] = next;
              if (reverseStarts[caller] !== reverseStarts[caller + 1]) {
                const wordIndex = caller >>> 5;
                const bit = 1 << (caller & 31);
                if ((inQueueBits[wordIndex] & bit) === 0) {
                  inQueueBits[wordIndex] |= bit;
                  workQueue[tail++] = caller;
                  if (tail === queueCapacity) tail = 0;
                }
              }
            }
          }
        }
      };
      let tail = 0;
      const usePuritySkip = fpOk && useFastFp && fpFinal !== undefined && fpRangeCount > 0;
      const usePurityPkSkip = fpOk && usePackFp && pkSnap !== undefined && pkRangeCount > 0;
      let fpi = 0;
      let pki = 0;
      for (let id = 0; id < definitionCount; id++) {
        if (usePuritySkip) {
          while (fpi < fpRangeCount && fastFixedPointRanges[fpi].end <= id) fpi++;
          if (fpi < fpRangeCount && id === fastFixedPointRanges[fpi].start) {
            id = fastFixedPointRanges[fpi].end - 1;
            fpi++;
            continue;
          }
        }
        if (usePurityPkSkip) {
          while (pki < pkRangeCount && packClusterRanges[pki].end <= id) pki++;
          if (pki < pkRangeCount && id === packClusterRanges[pki].start) {
            id = packClusterRanges[pki].end - 1;
            pki++;
            continue;
          }
        }
        const bits = localImpurity[id] & PURITY_MASK;
        if (bits !== 0) {
          purity[id] = bits;
          if (reverseStarts[id] !== reverseStarts[id + 1]) {
            inQueueBits[id >>> 5] |= 1 << (id & 31);
            workQueue[tail++] = id;
          }
        }
      }
      if (usePuritySkip) {
        for (let ai = 0; ai < activePrefixIds.length; ai++) {
          const id = activePrefixIds[ai];
          const bits = localImpurity[id] & PURITY_MASK;
          if (bits !== 0) {
            purity[id] = bits;
            inQueueBits[id >>> 5] |= 1 << (id & 31);
            workQueue[tail++] = id;
          }
        }
      }
      if (usePurityPkSkip && pkSnap !== undefined && pkIds !== undefined) {
        const pkIntRows = pkSnap.intRows;
        const pkIntNz = pkSnap.intNzPurity;
        for (let ni = 0; ni < pkIntNz.length; ni++) {
          const c = pkIntNz[ni];
          const id = pkIds[c];
          const bits = pkIntRows[c * words] & PURITY_MASK;
          if (bits !== 0) {
            purity[id] |= bits;
            if (reverseStarts[id] !== reverseStarts[id + 1]) {
              const wordIndex = id >>> 5;
              const bit = 1 << (id & 31);
              if ((inQueueBits[wordIndex] & bit) === 0) {
                inQueueBits[wordIndex] |= bit;
                workQueue[tail++] = id;
              }
            }
          }
        }
      }
      drainPurity(tail);
      if (
        fpOk &&
        usePackFp &&
        pkSnap !== undefined &&
        pkIds !== undefined &&
        pkExtIds !== undefined &&
        activeClusterCs.length > 0
      ) {
        const mw = pkSnap.hookMaskWords;
        const eCount = pkExtIds.length;
        const pkHookMask = pkSnap.hookMaskPurity;
        const extSubst = pkSnap.extHasSubstEdge;
        const prevHookBits = new Uint32Array(eCount);
        const changedMask = new Uint32Array(mw);
        for (let pass = 0; pass < 4; pass++) {
          changedMask.fill(0);
          let anyChanged = false;
          for (let ei = 0; ei < eCount; ei++) {
            const hId = pkExtIds[ei];
            const hb = purity[hId];
            if (hb === prevHookBits[ei]) continue;
            const hFlags = reads[hId * words] | startup[hId];
            const isOnce =
              (hFlags & STARTUP_MASK) === 0 && (zeroArityBits[hId >>> 5] & (1 << (hId & 31))) !== 0;
            if (isOnce && ((closedShown[hId] & SHOWN_MASK) === 0 || extSubst[ei] === 0)) continue;
            prevHookBits[ei] = hb;
            changedMask[ei >>> 5] |= 1 << (ei & 31);
            anyChanged = true;
          }
          if (!anyChanged) break;
          let propTail = 0;
          for (let ai = 0; ai < activeClusterCs.length; ai++) {
            const c = activeClusterCs[ai];
            const id = pkIds[c];
            let addBits = 0;
            const mBase = c * mw;
            for (let w = 0; w < mw; w++) {
              let m = pkHookMask[mBase + w] & changedMask[w];
              while (m !== 0) {
                const lsb = m & -m;
                const ei = (w << 5) + (31 - Math.clz32(lsb));
                addBits |= prevHookBits[ei];
                m ^= lsb;
              }
            }
            if (addBits !== 0) {
              const prev = purity[id];
              const next = prev | addBits;
              if (next !== prev) {
                purity[id] = next;
                if (reverseStarts[id] !== reverseStarts[id + 1]) {
                  const wordIndex = id >>> 5;
                  const bit = 1 << (id & 31);
                  if ((inQueueBits[wordIndex] & bit) === 0) {
                    inQueueBits[wordIndex] |= bit;
                    workQueue[propTail++] = id;
                  }
                }
              }
            }
          }
          if (propTail === 0) break;
          drainPurity(propTail);
        }
      }
      if (fpOk && useAnySkip) {
        const checkPurityExt = (extIds: Int32Array, expectedRows: Uint32Array) => {
          for (let ei = 0; ei < extIds.length; ei++) {
            if (purity[extIds[ei]] !== (expectedRows[ei * words] & PURITY_MASK)) return false;
          }
          return true;
        };
        const seedPurityAndDrain = (
          nodeIds: Int32Array,
          seedRows: Uint32Array,
          nzArr: Int32Array,
        ) => {
          let seedTail = 0;
          for (let ni = 0; ni < nzArr.length; ni++) {
            const t = nzArr[ni];
            const id = nodeIds[t];
            const bits = seedRows[t * words] & PURITY_MASK;
            if ((purity[id] & bits) !== bits) {
              purity[id] |= bits;
              if (reverseStarts[id] !== reverseStarts[id + 1]) {
                inQueueBits[id >>> 5] |= 1 << (id & 31);
                workQueue[seedTail++] = id;
              }
            }
          }
          if (seedTail > 0) drainPurity(seedTail);
        };
        const hasFp =
          useFastFp && fpFinal !== undefined && fpTreeIds !== undefined && fpExtIds !== undefined;
        const hasPk =
          usePackFp && pkSnap !== undefined && pkIds !== undefined && pkExtIds !== undefined;
        if (hasPk && hasFp) {
          if (checkPurityExt(pkExtIds, pkSnap.finalExtRows)) {
            seedPurityAndDrain(pkIds, pkSnap.finalRows, pkSnap.nzPurity);
            if (!checkPurityExt(fpExtIds, fpFinal.extRows)) {
              fpOk = false;
            } else {
              seedPurityAndDrain(fpTreeIds, fpFinal.rows, fpFinal.nzPurity);
            }
          } else if (checkPurityExt(fpExtIds, fpFinal.extRows)) {
            seedPurityAndDrain(fpTreeIds, fpFinal.rows, fpFinal.nzPurity);
            if (!checkPurityExt(pkExtIds, pkSnap.finalExtRows)) {
              fpOk = false;
            } else {
              seedPurityAndDrain(pkIds, pkSnap.finalRows, pkSnap.nzPurity);
            }
          } else {
            fpOk = false;
          }
          if (
            fpOk &&
            (!checkPurityExt(pkExtIds, pkSnap.finalExtRows) ||
              !checkPurityExt(fpExtIds, fpFinal.extRows))
          ) {
            fpOk = false;
          }
        } else if (hasPk) {
          if (!checkPurityExt(pkExtIds, pkSnap.finalExtRows)) {
            fpOk = false;
          } else {
            seedPurityAndDrain(pkIds, pkSnap.finalRows, pkSnap.nzPurity);
            if (!checkPurityExt(pkExtIds, pkSnap.finalExtRows)) fpOk = false;
          }
        } else if (hasFp) {
          if (!checkPurityExt(fpExtIds, fpFinal.extRows)) {
            fpOk = false;
          } else {
            seedPurityAndDrain(fpTreeIds, fpFinal.rows, fpFinal.nzPurity);
            if (!checkPurityExt(fpExtIds, fpFinal.extRows)) fpOk = false;
          }
        }
      }
    }
    if (useAnySkip && !fpOk) {
      return {
        fpValid: false,
        rows: reads,
        effects,
        closedShown,
        hasTlcEval: false,
        hasEffectful: false,
        reverseStarts,
        reverseCallers,
        callees,
        edgeFlags,
        owners,
      };
    }
    const rows = reads;
    let hasTlcEval = false;
    let hasEffectful = false;
    for (let id = 0; id < definitionCount; id++) {
      const position = id * words;
      const combined =
        (reads[position] & READ_MASK) |
        (startup[id] & ABOVE_CONSTANT_BOUND) |
        (levels[id] & TEMPORAL_LEVEL_FLAGS) |
        (purity[id] & PURITY_MASK) |
        ((closedShown[id] & SHOWN_MASK) === 0 ? 0 : REEVALUATION_SHOWN);
      rows[position] = combined;
      if ((combined & TLC_EVAL) !== 0) hasTlcEval = true;
      if ((combined & EFFECT_MASK) !== 0) hasEffectful = true;
    }
    return {
      fpValid: true,
      rows,
      effects,
      closedShown,
      hasTlcEval,
      hasEffectful,
      reverseStarts,
      reverseCallers,
      callees,
      edgeFlags,
      owners,
    };
  };
  let solved = solveGraph(localEdges, fastFixedPointActive, packFastFpActive);
  if (fastFixedPointActive || packFastFpActive) {
    if (!solved.fpValid) {
      if (packFastFpActive) {
        ensureResolvedPacks();
        recordingPackCluster = true;
      }
      fastFixedPointActive = false;
      fastFixedPointSkippedLets = false;
      fastFixedPointRanges = [];
      packFastFpActive = false;
      packFastFpSkippedLets = false;
      local.fill(0);
      localImpurity.fill(0);
      lets.parents.length = 0;
      lets.effects.length = 0;
      lets.numbers.clear();
      letStarts.fill(-1);
      extraCallers.length = 0;
      extraTargets.length = 0;
      localEdges = collectLocalEdges(true);
      solved = solveGraph(localEdges, false, false);
    }
  }
  const {
    rows,
    effects,
    closedShown,
    hasTlcEval,
    hasEffectful,
    reverseStarts,
    reverseCallers,
    callees,
    edgeFlags,
    owners,
  } = solved;
  for (let edge = 0; edge < callees.length; edge++) {
    const edgeOwner = owners[edge];
    if (edgeOwner === -1) continue;
    const calleeId = callees[edge];
    const callee = rows[calleeId * words];
    if ((callee & PURITY_MASK) === 0) continue;
    if (
      (callee & STARTUP_MASK) !== 0 ||
      (zeroArityBits[calleeId >>> 5] & (1 << (calleeId & 31))) === 0 ||
      ((edgeFlags[edge] & SUBSTITUTE_EDGE) !== 0 && (callee & REEVALUATION_SHOWN) !== 0)
    ) {
      lets.effects[edgeOwner] |= callee & PURITY_MASK;
    }
  }
  for (let number = lets.parents.length - 1; number >= 0; number--) {
    const parent = lets.parents[number];
    if (parent !== -1) lets.effects[parent] |= lets.effects[number];
  }
  if (
    savedFactsSnap !== undefined &&
    savedFactsTreeIds !== undefined &&
    savedFactsExtIds !== undefined &&
    onLocalFacts === undefined
  ) {
    const pCount = savedFactsTreeIds.length;
    const finalRows = new Uint32Array(pCount * words);
    const finalEffects = new Uint32Array(pCount);
    const finalClosedShown = new Uint32Array(pCount);
    const nzLevelsList: number[] = [];
    const nzStartupList: number[] = [];
    const nzClosedShownList: number[] = [];
    const nzEffectsList: number[] = [];
    const nzPurityList: number[] = [];
    const nzReadsList: number[] = [];
    for (let t = 0; t < pCount; t++) {
      const id = savedFactsTreeIds[t];
      const eff = effects[id];
      const cShown = closedShown[id] & SHOWN_MASK;
      finalEffects[t] = eff;
      finalClosedShown[t] = cShown;
      if ((eff & EFFECT_MASK) !== 0) nzEffectsList.push(t);
      if (cShown !== 0) nzClosedShownList.push(t);
      const src = id * words;
      const dst = t * words;
      const r0 = rows[src];
      finalRows[dst] = r0;
      if ((r0 & TEMPORAL_LEVEL_FLAGS) !== 0) nzLevelsList.push(t);
      if ((r0 & ABOVE_CONSTANT_BOUND) !== 0) nzStartupList.push(t);
      if ((r0 & PURITY_MASK) !== 0) nzPurityList.push(t);
      let hasRead = (r0 & READ_MASK) !== 0;
      for (let wi = 1; wi < words; wi++) {
        const rw = rows[src + wi];
        finalRows[dst + wi] = rw;
        if (rw !== 0) hasRead = true;
      }
      if (hasRead) nzReadsList.push(t);
    }
    const finalLetEffects = new Uint32Array(savedFactsSnap.letParents.length);
    const finalLetOffsets = new Int32Array(pCount).fill(-1);
    let letCursor = 0;
    for (let t = 0; t < pCount; t++) {
      const id = savedFactsTreeIds[t];
      const lCount = savedFactsSnap.letCounts[t];
      if (lCount > 0) {
        const startOff = savedFactsSnap.letStartOffsets[t];
        finalLetOffsets[t] = letCursor + startOff;
        const base = letStarts[id] - startOff;
        for (let li = 0; li < lCount; li++) {
          finalLetEffects[letCursor + li] = lets.effects[base + li];
        }
        letCursor += lCount;
      }
    }
    const eCount = savedFactsExtIds.length;
    const finalExtRows = new Uint32Array(eCount * words);
    const finalExtEffects = new Uint32Array(eCount);
    const finalExtClosedShown = new Uint32Array(eCount);
    const finalExtZeroArity = new Uint8Array(eCount);
    for (let ei = 0; ei < eCount; ei++) {
      const extId = savedFactsExtIds[ei];
      finalExtEffects[ei] = effects[extId];
      finalExtClosedShown[ei] = closedShown[extId] & SHOWN_MASK;
      finalExtZeroArity[ei] = (zeroArityBits[extId >>> 5] & (1 << (extId & 31))) !== 0 ? 1 : 0;
      const src = extId * words;
      const dst = ei * words;
      for (let wi = 0; wi < words; wi++) finalExtRows[dst + wi] = rows[src + wi];
    }
    savedFactsSnap.finalState = {
      rows: finalRows,
      effects: finalEffects,
      closedShown: finalClosedShown,
      letEffects: finalLetEffects,
      letOffsets: finalLetOffsets,
      extRows: finalExtRows,
      extEffects: finalExtEffects,
      extClosedShown: finalExtClosedShown,
      extZeroArity: finalExtZeroArity,
      nzLevels: Int32Array.from(nzLevelsList),
      nzStartup: Int32Array.from(nzStartupList),
      nzClosedShown: Int32Array.from(nzClosedShownList),
      nzEffects: Int32Array.from(nzEffectsList),
      nzPurity: Int32Array.from(nzPurityList),
      nzReads: Int32Array.from(nzReadsList),
      shownExcept: null,
      extShownExcept: null,
      nzShownExcept: null,
    };
  }
  if (
    recordingPackCluster &&
    !packFastFpActive &&
    packClusterKey !== undefined &&
    preparedTable !== undefined &&
    resolvedPacks.length === preparedTable.packs.length &&
    onLocalFacts === undefined &&
    onCachedFacts === undefined
  ) {
    const packs = preparedTable.packs;
    const cDefList: Definition[] = [];
    const cIdList: number[] = [];
    const cPackIdxList: number[] = [];
    const cSlotList: number[] = [];
    const rangeSpecs: PackClusterRangeSpec[] = [];
    let curStart = -1;
    let curOff = 0;
    let curLen = 0;
    for (let id = 0; id < definitionCount; id++) {
      const ent = getClusterEntry(id);
      if (ent === undefined) continue;
      const pkIdx = ent >>> PACK_SLOT_BITS;
      const pk = packs[pkIdx];
      if (pk === undefined || pk.words !== words) continue;
      if (curStart !== -1 && id === curStart + curLen) {
        curLen++;
      } else {
        if (curStart !== -1) rangeSpecs.push({ offset: curOff, length: curLen });
        curStart = id;
        curOff = cDefList.length;
        curLen = 1;
      }
      cDefList.push(getDef(id));
      cIdList.push(id);
      cPackIdxList.push(pkIdx);
      cSlotList.push(ent & PACK_SLOT_MASK);
    }
    if (curStart !== -1) rangeSpecs.push({ offset: curOff, length: curLen });
    const cCount = cDefList.length;
    if (cCount >= 64) {
      const idToC = new Int32Array(definitionCount).fill(-1);
      for (let c = 0; c < cCount; c++) idToC[cIdList[c]] = c;
      const extNameToSlot = new Map<string, number>();
      const extNames: string[] = [];
      const extIdsList: number[] = [];
      const extExtraNameToSlot = new Map<string, number>();
      const extExtraNames: string[] = [];
      const extExtraIdsList: number[] = [];
      let intEdgeTotal = 0;
      for (let c = 0; c < cCount; c++) {
        const pkIdx = cPackIdxList[c];
        const slot = cSlotList[c];
        const pk = packs[pkIdx];
        const resolved = resolvedPacks[pkIdx];
        const resolvedIds = resolved.calleeIds;
        const resolvedFlags = resolved.extraFlags;
        const eStart = pk.edgeStarts[slot];
        const eEnd = pk.edgeStarts[slot + 1];
        for (let ei = eStart; ei < eEnd; ei++) {
          const nameId = pk.edgeNameIds[ei];
          const targetId = resolvedIds[nameId];
          if (targetId <= -2) {
            const name = pk.calleeNames[nameId];
            if (!extExtraNameToSlot.has(name)) {
              extExtraNameToSlot.set(name, extExtraNames.length);
              extExtraNames.push(name);
              extExtraIdsList.push(-targetId - 2);
            }
            continue;
          }
          if (targetId < 0) continue;
          const targetC = idToC[targetId];
          if (targetC >= 0 && resolvedFlags[nameId] === 0) {
            intEdgeTotal++;
          } else {
            const name = pk.calleeNames[nameId];
            if (!extNameToSlot.has(name)) {
              extNameToSlot.set(name, extNames.length);
              extNames.push(name);
              extIdsList.push(targetId);
            }
          }
        }
      }
      {
        const cLocal = new Uint32Array(cCount * words);
        const cLocalImp = new Uint32Array(cCount);
        const cZeroArity = new Uint8Array(cCount);
        let allReady = true;
        for (let c = 0; c < cCount; c++) {
          const id = cIdList[c];
          const src = id * words;
          const dst = c * words;
          const l0 = local[src];
          if ((l0 & HAS_EXCEPT_READY) === 0) allReady = false;
          cLocal[dst] = l0;
          for (let wi = 1; wi < words; wi++) cLocal[dst + wi] = local[src + wi];
          cLocalImp[c] = localImpurity[id];
          cZeroArity[c] = (zeroArityBits[id >>> 5] & (1 << (id & 31))) !== 0 ? 1 : 0;
        }
        // Build tiny internal-only reverse graph over [0..cCount) to compute guaranteed lower bound B_int
        const intRevCounts = new Int32Array(cCount);
        const intEdgeSrc = new Int32Array(intEdgeTotal);
        const intEdgeDst = new Int32Array(intEdgeTotal);
        const intEdgeFlg = new Uint8Array(intEdgeTotal);
        let ieOut = 0;
        for (let c = 0; c < cCount; c++) {
          const pkIdx = cPackIdxList[c];
          const slot = cSlotList[c];
          const pk = packs[pkIdx];
          const resolved = resolvedPacks[pkIdx];
          const resolvedIds = resolved.calleeIds;
          const resolvedFlags = resolved.extraFlags;
          const eStart = pk.edgeStarts[slot];
          const eEnd = pk.edgeStarts[slot + 1];
          for (let ei = eStart; ei < eEnd; ei++) {
            const nameId = pk.edgeNameIds[ei];
            const targetId = resolvedIds[nameId];
            if (targetId < 0 || resolvedFlags[nameId] !== 0) continue;
            const targetC = idToC[targetId];
            if (targetC >= 0) {
              intEdgeSrc[ieOut] = c;
              intEdgeDst[ieOut] = targetC;
              intEdgeFlg[ieOut] = pk.edgeFlags[ei];
              intRevCounts[targetC]++;
              ieOut++;
            }
          }
        }
        const intRevStarts = new Int32Array(cCount + 1);
        for (let c = 0; c < cCount; c++) {
          intRevStarts[c + 1] = intRevStarts[c] + intRevCounts[c];
          intRevCounts[c] = intRevStarts[c];
        }
        const intRevCallers = new Int32Array(intEdgeTotal);
        const intRevFlags = new Uint8Array(intEdgeTotal);
        for (let i = 0; i < ieOut; i++) {
          const pos = intRevCounts[intEdgeDst[i]]++;
          intRevCallers[pos] = intEdgeSrc[i];
          intRevFlags[pos] = intEdgeFlg[i];
        }
        const iQ = new Int32Array(cCount + 1);
        const iInQ = new Uint8Array(cCount);
        const runIntSingle = (
          src: Uint32Array,
          stride: number,
          mask: number,
          reqFlags: number,
          forbFlags: number,
        ) => {
          const out = new Uint32Array(cCount);
          let head = 0;
          let tail = 0;
          for (let c = 0; c < cCount; c++) {
            const bits = src[c * stride] & mask;
            if (bits !== 0) {
              out[c] = bits;
              if (intRevStarts[c] !== intRevStarts[c + 1]) {
                iInQ[c] = 1;
                iQ[tail++] = c;
              }
            }
          }
          while (head !== tail) {
            const callee = iQ[head++];
            if (head === cCount + 1) head = 0;
            iInQ[callee] = 0;
            const bits = out[callee];
            const s = intRevStarts[callee];
            const e = intRevStarts[callee + 1];
            for (let ei = s; ei < e; ei++) {
              const flg = intRevFlags[ei];
              if ((flg & forbFlags) !== 0 || (flg & reqFlags) !== reqFlags) continue;
              const caller = intRevCallers[ei];
              const prev = out[caller];
              const next = prev | bits;
              if (next !== prev) {
                out[caller] = next;
                if (intRevStarts[caller] !== intRevStarts[caller + 1] && iInQ[caller] === 0) {
                  iInQ[caller] = 1;
                  iQ[tail++] = caller;
                  if (tail === cCount + 1) tail = 0;
                }
              }
            }
          }
          return out;
        };
        const intReads = cLocal.slice();
        {
          let head = 0;
          let tail = 0;
          for (let c = 0; c < cCount; c++) {
            if (intRevStarts[c] === intRevStarts[c + 1]) continue;
            const base = c * words;
            let has = (intReads[base] & READ_MASK) !== 0;
            for (let wi = 1; !has && wi < words; wi++) if (intReads[base + wi] !== 0) has = true;
            if (has) {
              iInQ[c] = 1;
              iQ[tail++] = c;
            }
          }
          while (head !== tail) {
            const callee = iQ[head++];
            if (head === cCount + 1) head = 0;
            iInQ[callee] = 0;
            const cBase = callee * words;
            const c0 = intReads[cBase] & READ_MASK;
            const s = intRevStarts[callee];
            const e = intRevStarts[callee + 1];
            for (let ei = s; ei < e; ei++) {
              if ((intRevFlags[ei] & OVERRIDDEN_EDGE) !== 0) continue;
              const caller = intRevCallers[ei];
              const pBase = caller * words;
              const prev0 = intReads[pBase];
              const next0 = prev0 | c0;
              let ch = next0 !== prev0;
              if (ch) intReads[pBase] = next0;
              for (let wi = 1; wi < words; wi++) {
                const pw = intReads[pBase + wi];
                const nw = pw | intReads[cBase + wi];
                if (nw !== pw) {
                  intReads[pBase + wi] = nw;
                  ch = true;
                }
              }
              if (ch && intRevStarts[caller] !== intRevStarts[caller + 1] && iInQ[caller] === 0) {
                iInQ[caller] = 1;
                iQ[tail++] = caller;
                if (tail === cCount + 1) tail = 0;
              }
            }
          }
        }
        const intLevels = runIntSingle(
          cLocal,
          words,
          TEMPORAL_LEVEL_FLAGS,
          LEVEL_EDGE,
          OVERRIDDEN_EDGE,
        );
        const intStartup = runIntSingle(
          cLocal,
          words,
          ABOVE_CONSTANT_BOUND,
          BOUND_EDGE,
          OVERRIDDEN_EDGE,
        );
        const intClosedShown =
          environment.substitutions.size > 0
            ? runIntSingle(cLocalImp, 1, SHOWN_MASK, 0, OVERRIDDEN_EDGE)
            : cLocalImp.slice();
        const intEffects = runIntSingle(cLocalImp, 1, EFFECT_MASK, 0, OVERRIDDEN_EDGE);
        const intPurity = new Uint32Array(cCount);
        {
          let head = 0;
          let tail = 0;
          for (let c = 0; c < cCount; c++) {
            const bits = cLocalImp[c] & PURITY_MASK;
            if (bits !== 0) {
              intPurity[c] = bits;
              if (intRevStarts[c] !== intRevStarts[c + 1]) {
                iInQ[c] = 1;
                iQ[tail++] = c;
              }
            }
          }
          while (head !== tail) {
            const callee = iQ[head++];
            if (head === cCount + 1) head = 0;
            iInQ[callee] = 0;
            const cFlags = intReads[callee * words] | intStartup[callee];
            const isOnce = (cFlags & STARTUP_MASK) === 0 && cZeroArity[callee] !== 0;
            const isShownSubst = isOnce && (intClosedShown[callee] & SHOWN_MASK) !== 0;
            if (isOnce && !isShownSubst) continue;
            const bits = intPurity[callee];
            const s = intRevStarts[callee];
            const e = intRevStarts[callee + 1];
            for (let ei = s; ei < e; ei++) {
              if (isOnce && (intRevFlags[ei] & SUBSTITUTE_EDGE) === 0) continue;
              const caller = intRevCallers[ei];
              const prev = intPurity[caller];
              const next = prev | bits;
              if (next !== prev) {
                intPurity[caller] = next;
                if (intRevStarts[caller] !== intRevStarts[caller + 1] && iInQ[caller] === 0) {
                  iInQ[caller] = 1;
                  iQ[tail++] = caller;
                  if (tail === cCount + 1) tail = 0;
                }
              }
            }
          }
        }
        const intShownEx = new Uint8Array(cCount);
        const intNzShownExList: number[] = [];
        {
          let head = 0;
          let tail = 0;
          for (let c = 0; c < cCount; c++) {
            if ((cLocal[c * words] & SHOWN_EXCEPT_MASK) !== 0) {
              intShownEx[c] = 1;
              iQ[tail++] = c;
            }
          }
          while (head < tail) {
            const target = iQ[head++];
            const s = intRevStarts[target];
            const e = intRevStarts[target + 1];
            for (let ei = s; ei < e; ei++) {
              const caller = intRevCallers[ei];
              if (intShownEx[caller] === 0) {
                intShownEx[caller] = 1;
                iQ[tail++] = caller;
              }
            }
          }
          for (let c = 0; c < cCount; c++) if (intShownEx[c] === 1) intNzShownExList.push(c);
        }
        const intNzReadsL: number[] = [];
        const intNzLevelsL: number[] = [];
        const intNzStartupL: number[] = [];
        const intNzClosedShownL: number[] = [];
        const intNzEffectsL: number[] = [];
        const intNzPurityL: number[] = [];
        for (let c = 0; c < cCount; c++) {
          const pos = c * words;
          const r0 =
            (intReads[pos] & READ_MASK) |
            (intStartup[c] & ABOVE_CONSTANT_BOUND) |
            (intLevels[c] & TEMPORAL_LEVEL_FLAGS) |
            (intPurity[c] & PURITY_MASK) |
            ((intClosedShown[c] & SHOWN_MASK) === 0 ? 0 : REEVALUATION_SHOWN);
          intReads[pos] = r0;
          if ((r0 & TEMPORAL_LEVEL_FLAGS) !== 0) intNzLevelsL.push(c);
          if ((r0 & ABOVE_CONSTANT_BOUND) !== 0) intNzStartupL.push(c);
          if ((intClosedShown[c] & SHOWN_MASK) !== 0) intNzClosedShownL.push(c);
          if ((intEffects[c] & EFFECT_MASK) !== 0) intNzEffectsL.push(c);
          if ((r0 & PURITY_MASK) !== 0) intNzPurityL.push(c);
          let hasRead = (r0 & READ_MASK) !== 0;
          for (let wi = 1; !hasRead && wi < words; wi++)
            if (intReads[pos + wi] !== 0) hasRead = true;
          if (hasRead) intNzReadsL.push(c);
        }
        const finalRows = new Uint32Array(cCount * words);
        const finalEffects = new Uint32Array(cCount);
        const finalClosedShown = new Uint32Array(cCount);
        const nzReadsL: number[] = [];
        const nzLevelsL: number[] = [];
        const nzStartupL: number[] = [];
        const nzClosedShownL: number[] = [];
        const nzEffectsL: number[] = [];
        const nzPurityL: number[] = [];
        let totalPackLets = 0;
        for (let c = 0; c < cCount; c++) {
          const pk = packs[cPackIdxList[c]];
          const slot = cSlotList[c];
          totalPackLets += pk.letStarts[slot + 1] - pk.letStarts[slot];
        }
        const finalLetEffects = new Uint32Array(totalPackLets);
        const finalLetOffsets = new Int32Array(cCount).fill(-1);
        let letCursor = 0;
        for (let c = 0; c < cCount; c++) {
          const id = cIdList[c];
          const eff = effects[id];
          const cShown = closedShown[id] & SHOWN_MASK;
          finalEffects[c] = eff;
          finalClosedShown[c] = cShown;
          if ((eff & EFFECT_MASK) !== 0) nzEffectsL.push(c);
          if (cShown !== 0) nzClosedShownL.push(c);
          const src = id * words;
          const dst = c * words;
          const r0 = rows[src];
          finalRows[dst] = r0;
          if ((r0 & TEMPORAL_LEVEL_FLAGS) !== 0) nzLevelsL.push(c);
          if ((r0 & ABOVE_CONSTANT_BOUND) !== 0) nzStartupL.push(c);
          if ((r0 & PURITY_MASK) !== 0) nzPurityL.push(c);
          let hasRead = (r0 & READ_MASK) !== 0;
          for (let wi = 1; wi < words; wi++) {
            const rw = rows[src + wi];
            finalRows[dst + wi] = rw;
            if (rw !== 0) hasRead = true;
          }
          if (hasRead) nzReadsL.push(c);
          const pk = packs[cPackIdxList[c]];
          const slot = cSlotList[c];
          const lCount = pk.letStarts[slot + 1] - pk.letStarts[slot];
          if (lCount > 0) {
            finalLetOffsets[c] = letCursor;
            const base = letStarts[id];
            for (let li = 0; li < lCount; li++) {
              finalLetEffects[letCursor + li] = lets.effects[base + li];
            }
            letCursor += lCount;
          }
        }
        const eCount = extIdsList.length;
        const extExtraCount = extExtraNames.length;
        const shownHookCount = eCount + extExtraCount;
        const extIdsArr = Int32Array.from(extIdsList);
        const extZeroArr = new Uint8Array(eCount);
        const extHasSubstArr = new Uint8Array(eCount);
        const hookSeedsPlain: number[][] = Array.from({ length: eCount }, () => []);
        const hookSeedsLevels: number[][] = Array.from({ length: eCount }, () => []);
        const hookSeedsStartup: number[][] = Array.from({ length: eCount }, () => []);
        const hookSeedsPurity: number[][] = Array.from({ length: eCount }, () => []);
        const hookSeedsShown: number[][] = Array.from({ length: shownHookCount }, () => []);
        for (let c = 0; c < cCount; c++) {
          const pkIdx = cPackIdxList[c];
          const slot = cSlotList[c];
          const pk = packs[pkIdx];
          const resolved = resolvedPacks[pkIdx];
          const resolvedIds = resolved.calleeIds;
          const resolvedFlags = resolved.extraFlags;
          const eStart = pk.edgeStarts[slot];
          const eEnd = pk.edgeStarts[slot + 1];
          for (let ei = eStart; ei < eEnd; ei++) {
            const nameId = pk.edgeNameIds[ei];
            const targetId = resolvedIds[nameId];
            if (targetId <= -2) {
              const xIdx = extExtraNameToSlot.get(pk.calleeNames[nameId]);
              if (xIdx !== undefined) hookSeedsShown[eCount + xIdx].push(c);
              continue;
            }
            if (targetId < 0) continue;
            const targetC = idToC[targetId];
            if (targetC >= 0 && resolvedFlags[nameId] === 0) continue;
            const hIdx = extNameToSlot.get(pk.calleeNames[nameId]);
            if (hIdx === undefined) continue;
            const flg = pk.edgeFlags[ei] | resolvedFlags[nameId];
            if ((flg & OVERRIDDEN_EDGE) === 0) {
              hookSeedsPlain[hIdx].push(c);
              if ((flg & LEVEL_EDGE) !== 0) hookSeedsLevels[hIdx].push(c);
              if ((flg & BOUND_EDGE) !== 0) hookSeedsStartup[hIdx].push(c);
            }
            hookSeedsPurity[hIdx].push(c);
            hookSeedsShown[hIdx].push(c);
            if ((flg & SUBSTITUTE_EDGE) !== 0) extHasSubstArr[hIdx] = 1;
          }
        }
        const hookMaskWords = (eCount + 31) >>> 5;
        const hookMaskShownWords = (shownHookCount + 31) >>> 5;
        const computeHookMask = (
          seedsByHook: number[][],
          hookCount: number,
          maskWords: number,
          reqFlags: number,
          forbFlags: number,
          usePurityRule: boolean,
        ): Uint32Array => {
          const out = new Uint32Array(cCount * maskWords);
          const seen = new Int32Array(cCount).fill(-1);
          for (let hi = 0; hi < hookCount; hi++) {
            const seeds = seedsByHook[hi];
            let head = 0;
            let tail = 0;
            for (let si = 0; si < seeds.length; si++) {
              const c = seeds[si];
              if (seen[c] !== hi) {
                seen[c] = hi;
                iQ[tail++] = c;
              }
            }
            while (head < tail) {
              const callee = iQ[head++];
              if (usePurityRule) {
                const cFlags = intReads[callee * words] | intStartup[callee];
                const isOnce = (cFlags & STARTUP_MASK) === 0 && cZeroArity[callee] !== 0;
                const isShownSubst = isOnce && (intClosedShown[callee] & SHOWN_MASK) !== 0;
                if (isOnce && !isShownSubst) continue;
                const s = intRevStarts[callee];
                const e = intRevStarts[callee + 1];
                for (let ei = s; ei < e; ei++) {
                  if (isOnce && (intRevFlags[ei] & SUBSTITUTE_EDGE) === 0) continue;
                  const caller = intRevCallers[ei];
                  if (seen[caller] !== hi) {
                    seen[caller] = hi;
                    iQ[tail++] = caller;
                  }
                }
              } else {
                const s = intRevStarts[callee];
                const e = intRevStarts[callee + 1];
                for (let ei = s; ei < e; ei++) {
                  const flg = intRevFlags[ei];
                  if ((flg & forbFlags) !== 0 || (flg & reqFlags) !== reqFlags) continue;
                  const caller = intRevCallers[ei];
                  if (seen[caller] !== hi) {
                    seen[caller] = hi;
                    iQ[tail++] = caller;
                  }
                }
              }
            }
            const wordOff = hi >>> 5;
            const bit = 1 << (hi & 31);
            for (let ti = 0; ti < tail; ti++) {
              out[iQ[ti] * maskWords + wordOff] |= bit;
            }
          }
          return out;
        };
        const hookMaskPlain = computeHookMask(
          hookSeedsPlain,
          eCount,
          hookMaskWords,
          0,
          OVERRIDDEN_EDGE,
          false,
        );
        const hookMaskLevels = computeHookMask(
          hookSeedsLevels,
          eCount,
          hookMaskWords,
          LEVEL_EDGE,
          OVERRIDDEN_EDGE,
          false,
        );
        const hookMaskStartup = computeHookMask(
          hookSeedsStartup,
          eCount,
          hookMaskWords,
          BOUND_EDGE,
          OVERRIDDEN_EDGE,
          false,
        );
        const hookMaskPurity = computeHookMask(hookSeedsPurity, eCount, hookMaskWords, 0, 0, true);
        const hookMaskShown = computeHookMask(
          hookSeedsShown,
          shownHookCount,
          hookMaskShownWords,
          0,
          0,
          false,
        );
        const finalExtRows = new Uint32Array(eCount * words);
        const finalExtEffects = new Uint32Array(eCount);
        const finalExtClosedShown = new Uint32Array(eCount);
        for (let ei = 0; ei < eCount; ei++) {
          const extId = extIdsArr[ei];
          finalExtEffects[ei] = effects[extId];
          finalExtClosedShown[ei] = closedShown[extId] & SHOWN_MASK;
          extZeroArr[ei] = (zeroArityBits[extId >>> 5] & (1 << (extId & 31))) !== 0 ? 1 : 0;
          const src = extId * words;
          const dst = ei * words;
          for (let wi = 0; wi < words; wi++) finalExtRows[dst + wi] = rows[src + wi];
        }
        const snap: PackClusterSnapshot = {
          packs: packs.slice(),
          words,
          clusterDefs: cDefList,
          rangeSpecs,
          clusterLocal: cLocal,
          clusterLocalImpurity: cLocalImp,
          allExceptReady: allReady,
          extNames,
          extZeroArity: extZeroArr,
          extHasSubstEdge: extHasSubstArr,
          extExtraNames,
          hookMaskWords,
          hookMaskPlain,
          hookMaskLevels,
          hookMaskStartup,
          hookMaskPurity,
          hookMaskShownWords,
          hookMaskShown,
          intRows: intReads,
          intEffects,
          intClosedShown,
          intNzReads: Int32Array.from(intNzReadsL),
          intNzLevels: Int32Array.from(intNzLevelsL),
          intNzStartup: Int32Array.from(intNzStartupL),
          intNzClosedShown: Int32Array.from(intNzClosedShownL),
          intNzEffects: Int32Array.from(intNzEffectsL),
          intNzPurity: Int32Array.from(intNzPurityL),
          finalRows,
          finalEffects,
          finalClosedShown,
          finalLetEffects,
          finalLetOffsets,
          finalExtRows,
          finalExtEffects,
          finalExtClosedShown,
          nzReads: Int32Array.from(nzReadsL),
          nzLevels: Int32Array.from(nzLevelsL),
          nzStartup: Int32Array.from(nzStartupL),
          nzClosedShown: Int32Array.from(nzClosedShownL),
          nzEffects: Int32Array.from(nzEffectsL),
          nzPurity: Int32Array.from(nzPurityL),
          intShownExcept: intShownEx,
          intNzShownExcept: Int32Array.from(intNzShownExList),
          finalShownExcept: null,
          finalExtShownExcept: null,
          finalExtExtraShownExcept: null,
          nzShownExcept: null,
        };
        savePackClusterSnapshot(packs[0], packClusterKey, snap);
        savedPackClusterSnap = snap;
        savedPackClusterIds = Int32Array.from(cIdList);
        savedPackClusterExtIds = extIdsArr;
        savedPackClusterExtExtraIds = Int32Array.from(extExtraIdsList);
      }
    }
  }
  const preparedLets: ((Definition | undefined)[] | undefined)[] = [];
  const getPreparedLetNumber = (definition: Definition) => {
    const owner = letOwners.find((noted) => noted.has(definition))?.get(definition);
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
    if (ids.has(definition)) return undefined;
    const number = lets.numbers.get(definition) ?? getPreparedLetNumber(definition);
    if (number !== undefined) return lets.effects[number];
    if (fastFixedPointSkippedLets && fastFixedPointSnap?.finalState !== undefined) {
      const owner = letOwners.find((noted) => noted.has(definition))?.get(definition);
      const id = owner === undefined ? undefined : ids.get(owner);
      if (owner !== undefined && id !== undefined) {
        for (let ri = 0; ri < fastFixedPointRanges.length; ri++) {
          const r = fastFixedPointRanges[ri];
          if (id >= r.start && id < r.end) {
            const tree = r.offset + (id - r.start);
            const startOff = fastFixedPointSnap.finalState.letOffsets[tree];
            if (startOff >= 0) {
              const position = (preparedLets[id] ??= collectLetDefinitions(
                owner,
                environment,
                words,
              )).indexOf(definition);
              if (position !== -1) {
                return fastFixedPointSnap.finalState.letEffects[startOff + position];
              }
            }
            break;
          }
        }
      }
    }
    if (packFastFpSkippedLets && packClusterSnap !== undefined) {
      const owner = letOwners.find((noted) => noted.has(definition))?.get(definition);
      const id = owner === undefined ? undefined : ids.get(owner);
      if (owner !== undefined && id !== undefined) {
        for (let ri = 0; ri < packClusterRanges.length; ri++) {
          const r = packClusterRanges[ri];
          if (id >= r.start && id < r.end) {
            const cIdx = r.offset + (id - r.start);
            const startOff = packClusterSnap.finalLetOffsets[cIdx];
            if (startOff >= 0) {
              const position = (preparedLets[id] ??= collectLetDefinitions(
                owner,
                environment,
                words,
              )).indexOf(definition);
              if (position !== -1) return packClusterSnap.finalLetEffects[startOff + position];
            }
            break;
          }
        }
      }
    }
    return undefined;
  };
  let shownExcept: Uint8Array | null | undefined;
  const initShownExcept = (): Uint8Array | null => {
    const canSkipReadyPrefix =
      fastFixedPointActive &&
      fastFixedPointSnap?.allExceptReady === true &&
      fastFixedPointRanges.length > 0;
    const canSkipReadyPack =
      packFastFpActive && packClusterSnap?.allExceptReady === true && packClusterRanges.length > 0;
    let fpReadyIdx = 0;
    let pkReadyIdx = 0;
    for (let index = 0; index < definitionCount; index++) {
      if (canSkipReadyPrefix) {
        while (
          fpReadyIdx < fastFixedPointRanges.length &&
          fastFixedPointRanges[fpReadyIdx].end <= index
        ) {
          fpReadyIdx++;
        }
        if (
          fpReadyIdx < fastFixedPointRanges.length &&
          index === fastFixedPointRanges[fpReadyIdx].start
        ) {
          index = fastFixedPointRanges[fpReadyIdx].end - 1;
          fpReadyIdx++;
          continue;
        }
      }
      if (canSkipReadyPack) {
        while (
          pkReadyIdx < packClusterRanges.length &&
          packClusterRanges[pkReadyIdx].end <= index
        ) {
          pkReadyIdx++;
        }
        if (
          pkReadyIdx < packClusterRanges.length &&
          index === packClusterRanges[pkReadyIdx].start
        ) {
          index = packClusterRanges[pkReadyIdx].end - 1;
          pkReadyIdx++;
          continue;
        }
      }
      if ((local[index * words] & HAS_EXCEPT_READY) === 0) return null;
    }
    const extraCount = extraReplaced.length;
    const totalCount = definitionCount + extraCount;
    const reached = new Uint8Array(totalCount);
    const queue = totalCount <= queueCapacity ? workQueue : new Int32Array(totalCount);
    let head = 0;
    let tail = 0;
    const canSkipShownPrefix =
      fastFixedPointActive &&
      fastFixedPointRanges.length > 0 &&
      fastFixedPointSnap?.finalState?.shownExcept !== null &&
      fastFixedPointSnap?.finalState?.shownExcept !== undefined &&
      fastFixedPointSnap?.finalState?.extShownExcept !== null &&
      fastFixedPointSnap?.finalState?.extShownExcept !== undefined;
    const canSkipShownPack =
      packFastFpActive &&
      packClusterRanges.length > 0 &&
      packClusterSnap?.finalShownExcept !== null &&
      packClusterSnap?.finalShownExcept !== undefined &&
      packClusterSnap?.finalExtShownExcept !== null &&
      packClusterSnap?.finalExtShownExcept !== undefined;
    let fpShownIdx = 0;
    let pkShownIdx = 0;
    for (let id = 0; id < definitionCount; id++) {
      if (canSkipShownPrefix) {
        while (
          fpShownIdx < fastFixedPointRanges.length &&
          fastFixedPointRanges[fpShownIdx].end <= id
        ) {
          fpShownIdx++;
        }
        if (
          fpShownIdx < fastFixedPointRanges.length &&
          id === fastFixedPointRanges[fpShownIdx].start
        ) {
          id = fastFixedPointRanges[fpShownIdx].end - 1;
          fpShownIdx++;
          continue;
        }
      }
      if (canSkipShownPack) {
        while (pkShownIdx < packClusterRanges.length && packClusterRanges[pkShownIdx].end <= id) {
          pkShownIdx++;
        }
        if (pkShownIdx < packClusterRanges.length && id === packClusterRanges[pkShownIdx].start) {
          id = packClusterRanges[pkShownIdx].end - 1;
          pkShownIdx++;
          continue;
        }
      }
      if ((local[id * words] & SHOWN_EXCEPT_MASK) !== 0 && reached[id] === 0) {
        reached[id] = 1;
        queue[tail++] = id;
      }
    }
    if (
      canSkipShownPack &&
      packClusterSnap?.intNzShownExcept !== null &&
      packClusterSnap?.intNzShownExcept !== undefined &&
      packClusterIds !== undefined
    ) {
      const intNz = packClusterSnap.intNzShownExcept;
      for (let ni = 0; ni < intNz.length; ni++) {
        const id = packClusterIds[intNz[ni]];
        if (reached[id] === 0) {
          reached[id] = 1;
          queue[tail++] = id;
        }
      }
    }
    let reverseExtra: Map<number, number[]> | undefined;
    const hasPackExtras =
      canSkipShownPack && packClusterExtExtraIds !== undefined && packClusterExtExtraIds.length > 0;
    if ((extraCallers.length > 0 || hasPackExtras) && extraCount > 0) {
      const extraRows = new Uint32Array(extraCount);
      const extraReady = new Uint8Array(extraCount);
      const extraEdges = new Map<number, number[]>();
      const addExtraEdge = (caller: number, target: number) => {
        const list = extraEdges.get(caller);
        if (list === undefined) extraEdges.set(caller, [target]);
        else list.push(target);
      };
      for (let index = 0; index < extraCallers.length; index++) {
        addExtraEdge(extraCallers[index], extraTargets[index]);
      }
      const hasSubstitutionsForExtra = environment.substitutions.size > 0;
      for (let index = 0; index < extraCount; index++) {
        const replaced = extraReplaced[index];
        const entry = preparedTable?.entries.get(replaced);
        if (entry !== undefined && preparedTable !== undefined) {
          const callerId = definitionCount + index;
          const packIndex = entry >>> PACK_SLOT_BITS;
          const slot = entry & PACK_SLOT_MASK;
          const pack = preparedTable.packs[packIndex];
          const rowFlags = pack.rows[slot * pack.words];
          if ((rowFlags & HAS_EXCEPT_READY) === 0) return null;
          extraRows[index] = rowFlags;
          extraReady[index] = 1;
          const resolvedPack = resolvedPacks[packIndex];
          const edgeStart = pack.edgeStarts[slot];
          const edgeEnd = pack.edgeStarts[slot + 1];
          const packEdgeNameIds = pack.edgeNameIds;
          if (resolvedPack !== undefined) {
            const resolvedIds = resolvedPack.calleeIds;
            for (let edgeIndex = edgeStart; edgeIndex < edgeEnd; edgeIndex++) {
              const resolved = resolvedIds[packEdgeNameIds[edgeIndex]];
              const targetId = resolved >= 0 ? resolved : resolved <= -2 ? -resolved - 2 : -1;
              if (targetId !== -1) addExtraEdge(callerId, targetId);
            }
          } else {
            const names = pack.calleeNames;
            for (let edgeIndex = edgeStart; edgeIndex < edgeEnd; edgeIndex++) {
              const name = names[packEdgeNameIds[edgeIndex]];
              const target = hasSubstitutionsForExtra
                ? (environment.substitutions.get(name) ?? name)
                : name;
              const callee = getAnalyzedDefinition(environment, target);
              let targetId = -1;
              if (callee !== undefined) {
                targetId = ids.get(callee) ?? -1;
              } else {
                const repl = environment.replacedDefinitions.get(target);
                if (repl !== undefined) targetId = extraIds.get(repl) ?? -1;
              }
              if (targetId !== -1) addExtraEdge(callerId, targetId);
            }
          }
        }
      }
      const ensureExtra = (extraIndex: number) => {
        if (extraReady[extraIndex] !== 0) return;
        extraReady[extraIndex] = 1;
        const replaced = extraReplaced[extraIndex];
        const callerId = definitionCount + extraIndex;
        if (replaced.kind === "Operator") {
          if (isPureConstantLazyDefinition(replaced)) {
            extraRows[extraIndex] = 0;
            return;
          }
          if (getStoredTableForExtra !== undefined) {
            const lazyStored = getLazyStoredBody(replaced);
            if (lazyStored !== undefined && lazyStored.stored.accepted !== undefined) {
              extraRows[extraIndex] = getStoredTableForExtra(lazyStored.stored).collectExtra(
                lazyStored.tree,
                (targetId) => addExtraEdge(callerId, targetId),
              );
              return;
            }
          }
        }
        const collected = collectLocalFacts(
          getFactExpressions(replaced, environment),
          environment,
          words,
        );
        extraRows[extraIndex] = collected.row[0];
        for (let edge = 0; edge < collected.callees.length; edge++) {
          const targetId = ids.get(collected.callees[edge]);
          if (targetId !== undefined) addExtraEdge(callerId, targetId);
        }
        const hasSubstitutions = environment.substitutions.size > 0;
        for (let edge = 0; edge < collected.replacedReferences.length; edge++) {
          const name = collected.replacedReferences[edge].name;
          const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
          const callee = environment.replacedDefinitions.get(target);
          const targetId = callee === undefined ? undefined : extraIds.get(callee);
          if (targetId !== undefined) addExtraEdge(callerId, targetId);
        }
      };
      const seenExtra = new Uint8Array(extraCount);
      const pendingExtras: number[] = [];
      for (let index = 0; index < extraTargets.length; index++) {
        const target = extraTargets[index];
        if (target >= definitionCount) {
          const extraIndex = target - definitionCount;
          if (seenExtra[extraIndex] === 0) {
            seenExtra[extraIndex] = 1;
            pendingExtras.push(extraIndex);
          }
        }
      }
      if (hasPackExtras && packClusterExtExtraIds !== undefined) {
        for (let index = 0; index < packClusterExtExtraIds.length; index++) {
          const target = packClusterExtExtraIds[index];
          if (target >= definitionCount) {
            const extraIndex = target - definitionCount;
            if (seenExtra[extraIndex] === 0) {
              seenExtra[extraIndex] = 1;
              pendingExtras.push(extraIndex);
            }
          }
        }
      }
      for (let cursor = 0; cursor < pendingExtras.length; cursor++) {
        const extraIndex = pendingExtras[cursor];
        ensureExtra(extraIndex);
        if ((extraRows[extraIndex] & SHOWN_EXCEPT_MASK) !== 0) {
          const nodeId = definitionCount + extraIndex;
          if (reached[nodeId] === 0) {
            reached[nodeId] = 1;
            queue[tail++] = nodeId;
          }
        }
        const outgoing = extraEdges.get(definitionCount + extraIndex);
        if (outgoing !== undefined) {
          for (let index = 0; index < outgoing.length; index++) {
            const target = outgoing[index];
            if (target >= definitionCount) {
              const nextExtra = target - definitionCount;
              if (seenExtra[nextExtra] === 0) {
                seenExtra[nextExtra] = 1;
                pendingExtras.push(nextExtra);
              }
            }
          }
        }
      }
      reverseExtra = new Map();
      for (const [caller, targets] of extraEdges) {
        for (let index = 0; index < targets.length; index++) {
          const target = targets[index];
          const callers = reverseExtra.get(target);
          if (callers === undefined) reverseExtra.set(target, [caller]);
          else callers.push(caller);
        }
      }
    }
    const drainReached = () => {
      while (head < tail) {
        const target = queue[head++];
        if (target < definitionCount) {
          const start = reverseStarts[target];
          const end = reverseStarts[target + 1];
          for (let edge = start; edge < end; edge++) {
            const caller = reverseCallers[edge];
            if (reached[caller] === 0) {
              reached[caller] = 1;
              queue[tail++] = caller;
            }
          }
        }
        if (reverseExtra !== undefined) {
          const callers = reverseExtra.get(target);
          if (callers !== undefined) {
            for (let index = 0; index < callers.length; index++) {
              const caller = callers[index];
              if (reached[caller] === 0) {
                reached[caller] = 1;
                queue[tail++] = caller;
              }
            }
          }
        }
      }
    };
    drainReached();
    if (
      canSkipShownPack &&
      packClusterSnap !== undefined &&
      packClusterIds !== undefined &&
      packClusterExtIds !== undefined &&
      packClusterExtExtraIds !== undefined
    ) {
      const mw = packClusterSnap.hookMaskShownWords;
      const eCount = packClusterExtIds.length;
      const xCount = packClusterExtExtraIds.length;
      const totalHooks = eCount + xCount;
      const pkHookMask = packClusterSnap.hookMaskShown;
      const prevHookReached = new Uint8Array(totalHooks);
      const changedMask = new Uint32Array(mw);
      const activeShownCs: number[] = [];
      const activeShownSeen = new Uint8Array(packClusterIds.length);
      for (let c = 0; c < packClusterIds.length; c++) {
        const id = packClusterIds[c];
        if (reverseStarts[id] !== reverseStarts[id + 1] || reverseExtra?.has(id)) {
          activeShownSeen[c] = 1;
          activeShownCs.push(c);
        }
      }
      for (let ei = 0; ei < eCount; ei++) {
        const extId = packClusterExtIds[ei];
        for (let ri = 0; ri < packClusterRanges.length; ri++) {
          const r = packClusterRanges[ri];
          if (extId >= r.start && extId < r.end) {
            const c = r.offset + (extId - r.start);
            if (activeShownSeen[c] === 0) {
              activeShownSeen[c] = 1;
              activeShownCs.push(c);
            }
            break;
          }
        }
      }
      if (fastFixedPointActive && fastFixedPointResolvedExt !== undefined) {
        for (let ei = 0; ei < fastFixedPointResolvedExt.length; ei++) {
          const extId = fastFixedPointResolvedExt[ei];
          for (let ri = 0; ri < packClusterRanges.length; ri++) {
            const r = packClusterRanges[ri];
            if (extId >= r.start && extId < r.end) {
              const c = r.offset + (extId - r.start);
              if (activeShownSeen[c] === 0) {
                activeShownSeen[c] = 1;
                activeShownCs.push(c);
              }
              break;
            }
          }
        }
      }
      for (let pass = 0; pass < 4; pass++) {
        changedMask.fill(0);
        let anyChanged = false;
        for (let ei = 0; ei < eCount; ei++) {
          if (reached[packClusterExtIds[ei]] !== 0 && prevHookReached[ei] === 0) {
            prevHookReached[ei] = 1;
            changedMask[ei >>> 5] |= 1 << (ei & 31);
            anyChanged = true;
          }
        }
        for (let xi = 0; xi < xCount; xi++) {
          const hi = eCount + xi;
          if (reached[packClusterExtExtraIds[xi]] !== 0 && prevHookReached[hi] === 0) {
            prevHookReached[hi] = 1;
            changedMask[hi >>> 5] |= 1 << (hi & 31);
            anyChanged = true;
          }
        }
        if (!anyChanged) break;
        head = 0;
        tail = 0;
        for (let ai = 0; ai < activeShownCs.length; ai++) {
          const c = activeShownCs[ai];
          const id = packClusterIds[c];
          if (reached[id] !== 0) continue;
          const mBase = c * mw;
          let hit = false;
          for (let w = 0; w < mw; w++) {
            if ((pkHookMask[mBase + w] & changedMask[w]) !== 0) {
              hit = true;
              break;
            }
          }
          if (hit) {
            reached[id] = 1;
            queue[tail++] = id;
          }
        }
        if (tail === 0) break;
        drainReached();
      }
    }
    const hasFpShown =
      fastFixedPointActive &&
      fastFixedPointSnap?.finalState?.shownExcept !== null &&
      fastFixedPointSnap?.finalState?.shownExcept !== undefined &&
      fastFixedPointSnap?.finalState?.extShownExcept !== null &&
      fastFixedPointSnap?.finalState?.extShownExcept !== undefined &&
      fastFixedPointTreeIds !== undefined &&
      fastFixedPointResolvedExt !== undefined;
    const hasPkShown =
      packFastFpActive &&
      packClusterSnap?.finalShownExcept !== null &&
      packClusterSnap?.finalShownExcept !== undefined &&
      packClusterSnap?.finalExtShownExcept !== null &&
      packClusterSnap?.finalExtShownExcept !== undefined &&
      packClusterSnap?.finalExtExtraShownExcept !== null &&
      packClusterSnap?.finalExtExtraShownExcept !== undefined &&
      packClusterIds !== undefined &&
      packClusterExtIds !== undefined &&
      packClusterExtExtraIds !== undefined;
    if (hasFpShown || hasPkShown) {
      const checkShownExt = (extIds: Int32Array, expected: Uint8Array) => {
        for (let ei = 0; ei < extIds.length; ei++) {
          if (reached[extIds[ei]] !== expected[ei]) return false;
        }
        return true;
      };
      const checkPkShownExt = () =>
        checkShownExt(packClusterExtIds!, packClusterSnap!.finalExtShownExcept!) &&
        checkShownExt(packClusterExtExtraIds!, packClusterSnap!.finalExtExtraShownExcept!);
      const seedShownAndDrain = (
        nodeIds: Int32Array,
        shownArr: Uint8Array,
        nzArr: Int32Array | null,
      ) => {
        head = 0;
        tail = 0;
        if (nzArr !== null) {
          for (let ni = 0; ni < nzArr.length; ni++) {
            const id = nodeIds[nzArr[ni]];
            if (reached[id] === 0) {
              reached[id] = 1;
              if (reverseStarts[id] !== reverseStarts[id + 1] || reverseExtra?.has(id)) {
                queue[tail++] = id;
              }
            }
          }
        } else {
          for (let t = 0; t < nodeIds.length; t++) {
            if (shownArr[t] === 1) {
              const id = nodeIds[t];
              if (reached[id] === 0) {
                reached[id] = 1;
                if (reverseStarts[id] !== reverseStarts[id + 1] || reverseExtra?.has(id)) {
                  queue[tail++] = id;
                }
              }
            }
          }
        }
        if (tail > 0) drainReached();
      };
      const replayShownExceptFallback = (): Uint8Array | null => {
        const fullReached = new Uint8Array(totalCount);
        const fullQueue = totalCount <= queueCapacity ? workQueue : new Int32Array(totalCount);
        let fHead = 0;
        let fTail = 0;
        for (let id = 0; id < definitionCount; id++) {
          if ((local[id * words] & SHOWN_EXCEPT_MASK) !== 0) {
            fullReached[id] = 1;
            fullQueue[fTail++] = id;
          }
        }
        const extraRev = new Map<number, number[]>();
        const addRev = (target: number, caller: number) => {
          const list = extraRev.get(target);
          if (list === undefined) extraRev.set(target, [caller]);
          else list.push(caller);
        };
        if (reverseExtra !== undefined) {
          for (const [target, callers] of reverseExtra) {
            extraRev.set(target, callers.slice());
          }
        }
        const pendingExtraList: number[] = [];
        const seenExtraSet = new Uint8Array(extraCount);
        const noteExtraTarget = (target: number, caller: number) => {
          addRev(target, caller);
          if (target >= definitionCount) {
            const xi = target - definitionCount;
            if (seenExtraSet[xi] === 0) {
              seenExtraSet[xi] = 1;
              pendingExtraList.push(xi);
            }
          }
        };
        if (
          fastFixedPointActive &&
          fastFixedPointSnap !== undefined &&
          fastFixedPointTreeIds !== undefined &&
          fastFixedPointResolvedExt !== undefined
        ) {
          const snap = fastFixedPointSnap;
          const eCounts = snap.edgeCounts;
          const sCallees = snap.callees;
          let cursor = 0;
          for (let t = 0; t < snap.prefixTreeCount; t++) {
            const caller = fastFixedPointTreeIds[t];
            const ec = eCounts[t];
            for (let ei = 0; ei < ec; ei++) {
              const raw = sCallees[cursor + ei];
              const target =
                raw >= 0 ? fastFixedPointTreeIds[raw] : fastFixedPointResolvedExt[-raw - 2];
              if (target >= 0) addRev(target, caller);
            }
            cursor += ec;
          }
          if (snap.relExtraCallerTrees.length > 0 && extraCount > 0) {
            const replacedByName = new Map<string, number>();
            for (let ri = 0; ri < extraCount; ri++)
              replacedByName.set(extraReplaced[ri].name, definitionCount + ri);
            for (let xi = 0; xi < snap.relExtraCallerTrees.length; xi++) {
              const caller = fastFixedPointTreeIds[snap.relExtraCallerTrees[xi]];
              const target = replacedByName.get(snap.extraTargetNames[snap.extraTargetSlots[xi]]);
              if (target !== undefined) noteExtraTarget(target, caller);
            }
          }
        }
        if (packFastFpActive && preparedTable !== undefined && packClusterIds !== undefined) {
          ensureResolvedPacks();
          const entriesMap = preparedTable.entries;
          const packs = preparedTable.packs;
          for (let c = 0; c < packClusterIds.length; c++) {
            const caller = packClusterIds[c];
            const ent = entriesMap.get(getDef(caller));
            if (ent === undefined) continue;
            const pkIdx = ent >>> PACK_SLOT_BITS;
            const slot = ent & PACK_SLOT_MASK;
            const pk = packs[pkIdx];
            const resolvedIds = resolvedPacks[pkIdx].calleeIds;
            const eStart = pk.edgeStarts[slot];
            const eEnd = pk.edgeStarts[slot + 1];
            const nameIds = pk.edgeNameIds;
            for (let ei = eStart; ei < eEnd; ei++) {
              const target = resolvedIds[nameIds[ei]];
              if (target >= 0) addRev(target, caller);
              else if (target <= -2) noteExtraTarget(-target - 2, caller);
            }
          }
        }
        for (let xi = 0; xi < extraCount; xi++) {
          if (reached[definitionCount + xi] !== 0 && fullReached[definitionCount + xi] === 0) {
            fullReached[definitionCount + xi] = 1;
            fullQueue[fTail++] = definitionCount + xi;
          }
        }
        if (pendingExtraList.length > 0 && extraCount > 0) {
          const hasSubs = environment.substitutions.size > 0;
          for (let ci = 0; ci < pendingExtraList.length; ci++) {
            const xi = pendingExtraList[ci];
            const nodeId = definitionCount + xi;
            const replaced = extraReplaced[xi];
            const ent = preparedTable?.entries.get(replaced);
            if (ent !== undefined && preparedTable !== undefined) {
              const pkIdx = ent >>> PACK_SLOT_BITS;
              const slot = ent & PACK_SLOT_MASK;
              const pk = preparedTable.packs[pkIdx];
              const rowFlags = pk.rows[slot * pk.words];
              if ((rowFlags & HAS_EXCEPT_READY) === 0) return null;
              if ((rowFlags & SHOWN_EXCEPT_MASK) !== 0 && fullReached[nodeId] === 0) {
                fullReached[nodeId] = 1;
                fullQueue[fTail++] = nodeId;
              }
              const rIds = resolvedPacks[pkIdx]?.calleeIds;
              for (let ei = pk.edgeStarts[slot]; ei < pk.edgeStarts[slot + 1]; ei++) {
                const res = rIds !== undefined ? rIds[pk.edgeNameIds[ei]] : -1;
                const tgt = res >= 0 ? res : res <= -2 ? -res - 2 : -1;
                if (tgt !== -1) noteExtraTarget(tgt, nodeId);
              }
            } else {
              let row0 = 0;
              if (replaced.kind === "Operator" && isPureConstantLazyDefinition(replaced)) {
                row0 = 0;
              } else if (replaced.kind === "Operator" && getStoredTableForExtra !== undefined) {
                const lazyStored = getLazyStoredBody(replaced);
                if (lazyStored !== undefined && lazyStored.stored.accepted !== undefined) {
                  row0 = getStoredTableForExtra(lazyStored.stored).collectExtra(
                    lazyStored.tree,
                    (tgt) => noteExtraTarget(tgt, nodeId),
                  );
                } else {
                  const collected = collectLocalFacts(
                    getFactExpressions(replaced, environment),
                    environment,
                    words,
                  );
                  row0 = collected.row[0];
                  for (const callee of collected.callees) {
                    const tid = ids.get(callee);
                    if (tid !== undefined) noteExtraTarget(tid, nodeId);
                  }
                  for (const ref of collected.replacedReferences) {
                    const tgtName = hasSubs
                      ? (environment.substitutions.get(ref.name) ?? ref.name)
                      : ref.name;
                    const callee = environment.replacedDefinitions.get(tgtName);
                    const tid = callee === undefined ? undefined : extraIds.get(callee);
                    if (tid !== undefined) noteExtraTarget(tid, nodeId);
                  }
                }
              } else {
                const collected = collectLocalFacts(
                  getFactExpressions(replaced, environment),
                  environment,
                  words,
                );
                row0 = collected.row[0];
                for (const callee of collected.callees) {
                  const tid = ids.get(callee);
                  if (tid !== undefined) noteExtraTarget(tid, nodeId);
                }
                for (const ref of collected.replacedReferences) {
                  const tgtName = hasSubs
                    ? (environment.substitutions.get(ref.name) ?? ref.name)
                    : ref.name;
                  const callee = environment.replacedDefinitions.get(tgtName);
                  const tid = callee === undefined ? undefined : extraIds.get(callee);
                  if (tid !== undefined) noteExtraTarget(tid, nodeId);
                }
              }
              if ((row0 & SHOWN_EXCEPT_MASK) !== 0 && fullReached[nodeId] === 0) {
                fullReached[nodeId] = 1;
                fullQueue[fTail++] = nodeId;
              }
            }
          }
        }
        while (fHead < fTail) {
          const target = fullQueue[fHead++];
          if (target < definitionCount) {
            const s = reverseStarts[target];
            const e = reverseStarts[target + 1];
            for (let edge = s; edge < e; edge++) {
              const caller = reverseCallers[edge];
              if (fullReached[caller] === 0) {
                fullReached[caller] = 1;
                fullQueue[fTail++] = caller;
              }
            }
          }
          const callers = extraRev.get(target);
          if (callers !== undefined) {
            for (let i = 0; i < callers.length; i++) {
              const caller = callers[i];
              if (fullReached[caller] === 0) {
                fullReached[caller] = 1;
                fullQueue[fTail++] = caller;
              }
            }
          }
        }
        return fullReached;
      };
      if (hasPkShown && hasFpShown) {
        const fpExt = fastFixedPointResolvedExt!;
        const fpExp = fastFixedPointSnap!.finalState!.extShownExcept!;
        if (checkPkShownExt()) {
          seedShownAndDrain(
            packClusterIds!,
            packClusterSnap!.finalShownExcept!,
            packClusterSnap!.nzShownExcept,
          );
          if (!checkShownExt(fpExt, fpExp)) return replayShownExceptFallback();
          seedShownAndDrain(
            fastFixedPointTreeIds!,
            fastFixedPointSnap!.finalState!.shownExcept!,
            fastFixedPointSnap!.finalState!.nzShownExcept,
          );
        } else if (checkShownExt(fpExt, fpExp)) {
          seedShownAndDrain(
            fastFixedPointTreeIds!,
            fastFixedPointSnap!.finalState!.shownExcept!,
            fastFixedPointSnap!.finalState!.nzShownExcept,
          );
          if (!checkPkShownExt()) return replayShownExceptFallback();
          seedShownAndDrain(
            packClusterIds!,
            packClusterSnap!.finalShownExcept!,
            packClusterSnap!.nzShownExcept,
          );
        } else {
          return replayShownExceptFallback();
        }
        if (!checkPkShownExt() || !checkShownExt(fpExt, fpExp)) return replayShownExceptFallback();
      } else if (hasPkShown) {
        if (!checkPkShownExt()) return replayShownExceptFallback();
        seedShownAndDrain(
          packClusterIds!,
          packClusterSnap!.finalShownExcept!,
          packClusterSnap!.nzShownExcept,
        );
        if (!checkPkShownExt()) return replayShownExceptFallback();
      } else if (hasFpShown) {
        const fpExt = fastFixedPointResolvedExt!;
        const fpExp = fastFixedPointSnap!.finalState!.extShownExcept!;
        if (!checkShownExt(fpExt, fpExp)) return replayShownExceptFallback();
        seedShownAndDrain(
          fastFixedPointTreeIds!,
          fastFixedPointSnap!.finalState!.shownExcept!,
          fastFixedPointSnap!.finalState!.nzShownExcept,
        );
        if (!checkShownExt(fpExt, fpExp)) return replayShownExceptFallback();
      }
    }
    if (
      !hasFpShown &&
      savedFactsSnap?.finalState !== undefined &&
      savedFactsSnap.finalState.shownExcept === null &&
      savedFactsTreeIds !== undefined &&
      savedFactsExtIds !== undefined
    ) {
      const fpShown = new Uint8Array(savedFactsTreeIds.length);
      const nzShownList: number[] = [];
      for (let t = 0; t < savedFactsTreeIds.length; t++) {
        const v = reached[savedFactsTreeIds[t]];
        fpShown[t] = v;
        if (v === 1) nzShownList.push(t);
      }
      const fpExtShown = new Uint8Array(savedFactsExtIds.length);
      for (let ei = 0; ei < savedFactsExtIds.length; ei++)
        fpExtShown[ei] = reached[savedFactsExtIds[ei]];
      savedFactsSnap.finalState.shownExcept = fpShown;
      savedFactsSnap.finalState.extShownExcept = fpExtShown;
      savedFactsSnap.finalState.nzShownExcept = Int32Array.from(nzShownList);
    }
    if (
      !hasPkShown &&
      savedPackClusterSnap !== undefined &&
      savedPackClusterSnap.finalShownExcept === null &&
      savedPackClusterIds !== undefined &&
      savedPackClusterExtIds !== undefined &&
      savedPackClusterExtExtraIds !== undefined
    ) {
      const pkShown = new Uint8Array(savedPackClusterIds.length);
      const pkNzShownList: number[] = [];
      for (let c = 0; c < savedPackClusterIds.length; c++) {
        const v = reached[savedPackClusterIds[c]];
        pkShown[c] = v;
        if (v === 1) pkNzShownList.push(c);
      }
      const pkExtShown = new Uint8Array(savedPackClusterExtIds.length);
      for (let ei = 0; ei < savedPackClusterExtIds.length; ei++) {
        pkExtShown[ei] = reached[savedPackClusterExtIds[ei]];
      }
      const pkExtExtraShown = new Uint8Array(savedPackClusterExtExtraIds.length);
      for (let ei = 0; ei < savedPackClusterExtExtraIds.length; ei++) {
        pkExtExtraShown[ei] = reached[savedPackClusterExtExtraIds[ei]];
      }
      savedPackClusterSnap.finalShownExcept = pkShown;
      savedPackClusterSnap.finalExtShownExcept = pkExtShown;
      savedPackClusterSnap.finalExtExtraShownExcept = pkExtExtraShown;
      savedPackClusterSnap.nzShownExcept = Int32Array.from(pkNzShownList);
    }
    return reached;
  };
  const getShownExceptById = (id: number): boolean | undefined => {
    if (shared !== undefined) return undefined;
    if (shownExcept === undefined) shownExcept = initShownExcept();
    if (shownExcept === null) return undefined;
    return shownExcept[id] === 1;
  };
  const getShownExcept = (definition: Definition): boolean | undefined => {
    if (shared !== undefined) return undefined;
    const id = ids.get(definition);
    if (id === undefined) return undefined;
    return getShownExceptById(id);
  };
  const getFastStartupStatus = (id: number): 0 | 1 | 2 => {
    const flags = rows[id * words];
    if ((flags & ABOVE_CONSTANT_BOUND) !== 0) return 0;
    if ((flags & EFFECT_MASK) !== 0) return 2;
    return getShownExceptById(id) === false ? 1 : 2;
  };
  const isFastDeferrableStartup = (id: number): boolean => getFastStartupStatus(id) !== 2;
  if (onCachedFacts !== undefined && shared === undefined) {
    if (shownExcept === undefined) shownExcept = initShownExcept();
    onCachedFacts({
      definitionCount,
      words,
      local,
      rows,
      effects,
      letStarts,
      letEffects: Uint32Array.from(lets.effects),
      shownExcept: shownExcept === null ? null : shownExcept.subarray(0, definitionCount),
      hasTlcEval,
      hasEffectful,
    });
  }
  const varying = collectReachedBodies(definitions, assumptions, environment, {
    ids,
    effects,
    rows,
    local,
    words,
    lazyGroup: ids.getLazyGroup(),
    lazyBase: ids.getLazyBase(),
    lazyEnd: ids.getLazyBase() >= 0 ? ids.getLazyBase() + ids.getLazyLen() : -1,
    lazyExtraIds: ids.getLazyExtraIds(),
  });
  const hasEffectfulValue = varying.hasEffectfulValue;
  let replayed: Definition[] | undefined;
  return {
    ids,
    definitions,
    getLazyIdAtPos,
    rows,
    words,
    hasTlcEval,
    hasEffectful,
    getShownExcept,
    isFastDeferrableStartup,
    getFastStartupStatus,
    getLetEffects,
    getReplayedDefinitions: () => {
      if (replayed === undefined) {
        replayed = [];
        for (let id = 0; id < definitions.length; id++) {
          if ((rows[id * words] & EFFECT_FLAGS.replayed) !== 0) {
            replayed.push(definitions[id]);
          }
        }
      }
      return replayed;
    },
    isVaryingBody: (body) =>
      varying.bodies.has(body) ||
      (hasEffectfulValue && varying.getWalked().parameterBodies.has(body)),
    isStreamedBody: (body) => varying.getWalked().streamedBodies.has(body),
  };
};

const getRow = (definition: Definition, environment: Environment): Uint32Array => {
  const facts = environment.facts;
  const id = facts.ids.get(definition);
  return id === undefined
    ? getExpressionsRow(getFactExpressions(definition, environment), environment)
    : facts.rows.subarray(id * facts.words, (id + 1) * facts.words);
};

const getRowFlags = (definition: Definition, environment: Environment): number => {
  const facts = environment.facts;
  const id = facts.ids.get(definition);
  return id === undefined
    ? getExpressionsRow(getFactExpressions(definition, environment), environment)[0]
    : facts.rows[id * facts.words];
};

const getExpressionsRow = (expressions: Expression[], environment: Environment) => {
  const words = environment.facts.words;
  const local = collectLocalFacts(expressions, environment, words);
  const row = local.row;
  for (let edge = 0; edge < local.callees.length; edge++) {
    const flags = local.edgeFlags[edge];
    const callee = getRow(local.callees[edge], environment);
    if ((flags & OVERRIDDEN_EDGE) === 0) {
      row[0] |= callee[0] & READ_MASK;
      if ((flags & BOUND_EDGE) !== 0) row[0] |= callee[0] & ABOVE_CONSTANT_BOUND;
      if ((flags & LEVEL_EDGE) !== 0) row[0] |= callee[0] & TEMPORAL_LEVEL_FLAGS;
      for (let word = 1; word < words; word++) row[word] |= callee[word];
    }
    if (isPurityInherited(local.callees[edge], flags, callee[0])) row[0] |= callee[0] & PURITY_MASK;
  }
  return row;
};

const isPurityInherited = (callee: Definition, edgeFlags: number, flags: number) =>
  !isEvaluatedOnce(callee, flags) ||
  ((edgeFlags & SUBSTITUTE_EDGE) !== 0 && (flags & REEVALUATION_SHOWN) !== 0);

const getOuterReach = (
  expressions: Expression[],
  scope: ReadonlyMap<string, number>,
  mask = PARAMETER_REACH | EFFECT_REACH,
) => {
  if (scope.size === 0) return 0;
  let reach = 0;
  const visit = (expression: Expression): boolean => {
    let node = expression;
    for (;;) {
      const name = getReferencedName(node);
      if (name !== undefined && (isLocallyResolved(node) || node.kind === "OperatorReference")) {
        reach |= scope.get(name) ?? 0;
        if ((reach & mask) === mask) return true;
      }
      if (node.kind !== "If" && node.kind !== "Let") return someChild(node, visit);
      if (someChildBeforeLast(node, visit)) return true;
      node = getLastChild(node);
    }
  };
  for (let index = 0; index < expressions.length; index++) {
    if (visit(expressions[index])) break;
  }
  return reach & mask;
};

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

const collectReachedBodies = (
  definitions: Definition[],
  assumptions: Expression[],
  environment: DefinitionNames,
  effectRows: EffectRows,
): VaryingParts => {
  const varyingBodies = new Set<Expression>();
  const streamedBodies = new Set<Expression>();
  const parameterBodies = new Set<Expression>();
  let hasEffectfulValue = false;
  const words = effectRows.words;
  const isEffectfulDefinition = (id: number) => (effectRows.effects[id] & EFFECT_MASK) !== 0;
  const hasSubstitutions = environment.substitutions.size > 0;
  const hasConstants = environment.constants.size > 0;
  const hasEffect = (expressions: Expression[]) => {
    const visitNode = (expression: Expression): boolean => {
      let node = expression;
      for (;;) {
        if (
          node.kind === "Let" &&
          (environment.boundSubstitutions.lets.has(node) ||
            node.definitions.some(
              (inner) => isLetSubstitute(inner) || "standardDefinition" in inner,
            ))
        ) {
          const facts = collectLocalFacts([node], environment, words);
          return (
            (facts.row[0] & EFFECT_MASK) !== 0 ||
            facts.callees.some(
              (callee, edge) =>
                (facts.edgeFlags[edge] & OVERRIDDEN_EDGE) === 0 &&
                isEffectfulDefinition(effectRows.ids.get(callee) ?? -1),
            )
          );
        }
        const name = getReferencedName(node);
        if (name !== undefined && !isLocallyResolved(node)) {
          const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
          const definition = getAnalyzedDefinition(environment, target);
          const isOverridden = hasConstants && environment.constants.has(name);
          if (definition !== undefined) {
            if (!isOverridden && isEffectfulDefinition(effectRows.ids.get(definition) ?? -1)) {
              return true;
            }
          } else {
            const builtin = environment.builtins.get(target);
            const builtinName = builtin?.name ?? target;
            if (IMPURE_BUILTINS.has(builtinName) || builtin?.isStateLevel === true) {
              const isLevelRead =
                builtinName === "TLCGet" &&
                node.kind === "Apply" &&
                node.args.length === 1 &&
                node.args[0].kind === "String" &&
                node.args[0].value === "level";
              if (builtinName !== "Assert" && !isLevelRead) return true;
            }
            if (builtin !== undefined && RANDOM_BUILTINS.has(builtin.name)) return true;
          }
        }
        if (node.kind !== "If" && node.kind !== "Let") return someChild(node, visitNode);
        if (someChildBeforeLast(node, visitNode)) return true;
        node = getLastChild(node);
      }
    };
    for (let index = 0; index < expressions.length; index++) {
      if (visitNode(expressions[index])) return true;
    }
    return false;
  };
  const hasStream = (expressions: Expression[]) => {
    const visitNode = (expression: Expression): boolean => {
      let node = expression;
      for (;;) {
        if (
          node.kind === "Let" &&
          (environment.boundSubstitutions.lets.has(node) ||
            node.definitions.some(
              (inner) => isLetSubstitute(inner) || "standardDefinition" in inner,
            ))
        ) {
          const facts = collectLocalFacts([node], environment, words);
          return (
            (facts.row[0] & STREAMED) !== 0 ||
            facts.callees.some((callee, edge) => {
              const flags = effectRows.rows[(effectRows.ids.get(callee) ?? -1) * words];
              return (
                isPurityInherited(callee, facts.edgeFlags[edge], flags) && (flags & STREAMED) !== 0
              );
            })
          );
        }
        const name = getReferencedName(node);
        if (name !== undefined && !isLocallyResolved(node)) {
          const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
          const definition = getAnalyzedDefinition(environment, target);
          if (definition !== undefined) {
            const flags = effectRows.rows[(effectRows.ids.get(definition) ?? -1) * words];
            if (
              (flags & STREAMED) !== 0 &&
              isPurityInherited(definition, target !== name ? SUBSTITUTE_EDGE : 0, flags)
            ) {
              return true;
            }
          } else {
            const builtin = environment.builtins.get(target);
            const builtinName = builtin?.name ?? target;
            if (STREAMED_BUILTINS.has(builtinName)) return true;
          }
        }
        if (node.kind !== "If" && node.kind !== "Let") return someChild(node, visitNode);
        if (someChildBeforeLast(node, visitNode)) return true;
        node = getLastChild(node);
      }
    };
    for (let index = 0; index < expressions.length; index++) {
      if (visitNode(expressions[index])) return true;
    }
    return false;
  };
  const getReach = (expressions: Expression[], isEffectful: boolean) =>
    (isEffectful && hasEffect(expressions) ? EFFECT_REACH : 0) | getOuterReach(expressions, scope);
  const getDefinitionReach = (
    expressions: Expression[],
    isEffectful: boolean,
    isStreamed: boolean,
  ) =>
    (isEffectful && hasEffect(expressions) ? EFFECT_REACH : 0) |
    (isStreamed && hasStream(expressions) ? STREAM_REACH : 0) |
    getOuterReach(expressions, scope, PARAMETER_REACH | EFFECT_REACH | STREAM_REACH);
  const scope = new Map<string, number>();
  const savedNames: string[] = [];
  const savedValues: (number | undefined)[] = [];
  const pushBinding = (name: string, value: number) => {
    savedNames.push(name);
    savedValues.push(scope.get(name));
    scope.set(name, value);
  };
  const unwindBindings = (mark: number) => {
    while (savedNames.length > mark) {
      const name = savedNames.pop();
      const previous = savedValues.pop();
      if (name === undefined) continue;
      if (previous === undefined) scope.delete(name);
      else scope.set(name, previous);
    }
  };
  const addValue = (expressions: Expression[], isEffectful: boolean) => {
    hasEffectfulValue ||= isEffectful && (getReach(expressions, true) & EFFECT_REACH) !== 0;
  };
  const addBody = (expressions: Expression[], body: Expression, isEffectful: boolean) => {
    const reach = getOuterReach(expressions, scope);
    if ((reach & EFFECT_REACH) !== 0) varyingBodies.add(body);
    else if (reach !== 0) parameterBodies.add(body);
    addValue(expressions, isEffectful);
  };
  const visitBounds = (
    bounds: Bound[],
    body: Expression,
    reach: number,
    isEffectful: boolean,
    isStreamed: boolean,
  ) => {
    const sets: Expression[] = [];
    for (let index = 0; index < bounds.length; index++) {
      const set = bounds[index].set;
      sets.push(set);
      visit(set, isEffectful, isStreamed);
    }
    const boundReach = reach | getReach(sets, isEffectful);
    if (boundReach === 0) {
      visit(body, isEffectful, isStreamed);
      return;
    }
    const mark = savedNames.length;
    const names = getBoundNames(bounds);
    for (let index = 0; index < names.length; index++) {
      pushBinding(names[index], boundReach);
    }
    visit(body, isEffectful, isStreamed);
    unwindBindings(mark);
  };
  const visitDefinition = (definition: Definition, isEffectful: boolean, isStreamed: boolean) => {
    const mark = savedNames.length;
    if (definition.kind !== "Function") {
      for (let index = 0; index < definition.params.length; index++) {
        pushBinding(definition.params[index].name, PARAMETER_REACH);
      }
      visit(definition.body, isEffectful, isStreamed);
      unwindBindings(mark);
      return;
    }
    pushBinding(definition.name, 0);
    addBody([definition.body], definition.body, isEffectful);
    unwindBindings(mark);
    visitBounds(definition.bounds, definition.body, PARAMETER_REACH, isEffectful, isStreamed);
  };
  const visitLetDefinitions = (
    node: Expression & { kind: "Let" },
    isEffectful: boolean,
    isStreamed: boolean,
  ) => {
    const isRecursive = node.definitions.some((definition) => definition.isRecursive);
    const sharedReach = isRecursive
      ? getDefinitionReach(
          node.definitions.flatMap(getDefinitionExpressions),
          isEffectful,
          isStreamed,
        )
      : 0;
    for (let index = 0; index < node.definitions.length; index++) {
      const definition = node.definitions[index];
      const reach = isRecursive
        ? sharedReach
        : !isEffectful && !isStreamed && scope.size === 0
          ? 0
          : getDefinitionReach(getDefinitionExpressions(definition), isEffectful, isStreamed);
      if ((reach & EFFECT_REACH) !== 0 && definition.kind === "Operator") {
        varyingBodies.add(definition.body);
      }
      if ((reach & STREAM_REACH) !== 0) streamedBodies.add(definition.body);
      if (reach !== 0) {
        pushBinding(definition.name, isParameterized(definition) ? reach | OPERATOR_NAME : reach);
      }
    }
    for (let index = 0; index < node.definitions.length; index++) {
      visitDefinition(node.definitions[index], isEffectful, isStreamed);
    }
  };
  const visitBranches = (expression: Expression, isEffectful: boolean, isStreamed: boolean) => {
    const mark = savedNames.length;
    let node = expression;
    while (node.kind === "If" || node.kind === "Let") {
      if (node.kind === "If") {
        visit(node.condition, isEffectful, isStreamed);
        visit(node.consequent, isEffectful, isStreamed);
      } else {
        visitLetDefinitions(node, isEffectful, isStreamed);
      }
      node = getLastChild(node);
    }
    visit(node, isEffectful, isStreamed);
    unwindBindings(mark);
  };
  let isCurrentEffectful = false;
  let isCurrentStreamed = false;
  const visitChild = (child: Expression) => visit(child, isCurrentEffectful, isCurrentStreamed);
  const visit = (node: Expression, isEffectful: boolean, isStreamed: boolean): void => {
    if (isEffectful && node.kind === "Apply") {
      const args = node.args;
      for (let index = 0; index < args.length; index++) {
        const argument = args[index];
        if (isOperatorName(argument, scope, environment)) addValue([argument], true);
      }
    }
    switch (node.kind) {
      case "Lambda": {
        addValue([node.body], isEffectful);
        const mark = savedNames.length;
        for (let index = 0; index < node.params.length; index++) {
          pushBinding(node.params[index], PARAMETER_REACH);
        }
        visit(node.body, isEffectful, isStreamed);
        unwindBindings(mark);
        return;
      }
      case "If":
      case "Let":
        return visitBranches(node, isEffectful, isStreamed);
      case "FunctionConstruction":
        addBody([node.body], node.body, isEffectful);
        return visitBounds(node.bounds, node.body, PARAMETER_REACH, isEffectful, isStreamed);
      case "Forall":
      case "Exists":
        return visitBounds(node.bounds, node.body, 0, isEffectful, isStreamed);
      case "SetMap":
        return visitBounds(node.bounds, node.expression, 0, isEffectful, isStreamed);
      case "SetFilter":
        addBody([node.bound.set, node.predicate], node.predicate, isEffectful);
        return visitBounds([node.bound], node.predicate, PARAMETER_REACH, isEffectful, isStreamed);
      case "Choose":
        return node.set
          ? visitBounds(
              [{ pattern: node.pattern, set: node.set }],
              node.body,
              0,
              isEffectful,
              isStreamed,
            )
          : visit(node.body, isEffectful, isStreamed);
      default: {
        isCurrentEffectful = isEffectful;
        isCurrentStreamed = isStreamed;
        forEachChild(node, visitChild);
        return;
      }
    }
  };
  const PURE_INF = 0x7fffffff;
  const hasPureOuterReach = (expressions: Expression[]) => {
    if (scope.size === 0) return false;
    const visitCheck = (expression: Expression): boolean => {
      let node = expression;
      for (;;) {
        const name = getReferencedName(node);
        if (name !== undefined && (isLocallyResolved(node) || node.kind === "OperatorReference")) {
          const boundDepth = scope.get(name);
          if (boundDepth !== undefined && boundDepth > 0) return true;
        }
        if (node.kind !== "If" && node.kind !== "Let") return someChild(node, visitCheck);
        if (someChildBeforeLast(node, visitCheck)) return true;
        node = getLastChild(node);
      }
    };
    for (let index = 0; index < expressions.length; index++) {
      if (visitCheck(expressions[index])) return true;
    }
    return false;
  };
  const pushPureBinding = (name: string, depthVal: number) => {
    const previous = scope.get(name);
    if (previous !== undefined && previous > 0 && previous <= depthVal) return;
    savedNames.push(name);
    savedValues.push(previous);
    scope.set(name, depthVal);
  };
  let pureChildDepth = 0;
  let pureChildMin = PURE_INF;
  const visitPureChild = (child: Expression) => {
    const childMin = visitPure(child, pureChildDepth);
    if (childMin < pureChildMin) pureChildMin = childMin;
  };
  const visitPureBounds = (bounds: Bound[], body: Expression, depth: number): number => {
    let setMin = PURE_INF;
    for (let index = 0; index < bounds.length; index++) {
      const boundMin = visitPure(bounds[index].set, depth);
      if (boundMin < setMin) setMin = boundMin;
    }
    if (setMin > depth) {
      const bodyMin = visitPure(body, depth);
      return bodyMin < setMin ? bodyMin : setMin;
    }
    const mark = savedNames.length;
    const names = getBoundNames(bounds);
    for (let index = 0; index < names.length; index++) {
      pushPureBinding(names[index], setMin);
    }
    const bodyMin = visitPure(body, depth);
    unwindBindings(mark);
    return bodyMin < setMin ? bodyMin : setMin;
  };
  const visitPureLetDefinitions = (node: Expression & { kind: "Let" }, depth: number) => {
    const defs = node.definitions;
    let isRecursive = false;
    let hasFunction = false;
    for (let index = 0; index < defs.length; index++) {
      if (defs[index].isRecursive) isRecursive = true;
      if (defs[index].kind === "Function") hasFunction = true;
    }
    if (isRecursive || hasFunction) {
      let min = PURE_INF;
      const sharedReach = isRecursive
        ? hasPureOuterReach(defs.flatMap(getDefinitionExpressions))
        : false;
      for (let index = 0; index < defs.length; index++) {
        const def = defs[index];
        const reach = isRecursive
          ? sharedReach
          : scope.size === 0
            ? false
            : hasPureOuterReach(getDefinitionExpressions(def));
        if (reach) {
          pushPureBinding(def.name, depth);
          if (depth < min) min = depth;
        }
      }
      for (let index = 0; index < defs.length; index++) {
        const def = defs[index];
        const defMin = visitPureDefinition(def, depth);
        if (defMin < min) min = defMin;
      }
      return min;
    }
    let min = PURE_INF;
    for (let index = 0; index < defs.length; index++) {
      const def = defs[index];
      if (def.kind !== "Operator") continue;
      let defMin: number;
      if (def.params.length === 0) {
        defMin = visitPure(def.body, depth);
      } else {
        const paramMark = savedNames.length;
        const innerDepth = depth + 1;
        for (let paramIndex = 0; paramIndex < def.params.length; paramIndex++) {
          pushPureBinding(def.params[paramIndex].name, innerDepth);
        }
        defMin = visitPure(def.body, innerDepth);
        unwindBindings(paramMark);
      }
      if (defMin <= depth) {
        if (defMin < min) min = defMin;
        pushPureBinding(def.name, defMin);
      }
    }
    return min;
  };
  const visitPureBranches = (expression: Expression, depth: number) => {
    const mark = savedNames.length;
    let min = PURE_INF;
    let node = expression;
    while (node.kind === "If" || node.kind === "Let") {
      if (node.kind === "If") {
        const conditionMin = visitPure(node.condition, depth);
        if (conditionMin < min) min = conditionMin;
        const consequentMin = visitPure(node.consequent, depth);
        if (consequentMin < min) min = consequentMin;
      } else {
        const definitionsMin = visitPureLetDefinitions(node, depth);
        if (definitionsMin < min) min = definitionsMin;
      }
      node = getLastChild(node);
    }
    const lastMin = visitPure(node, depth);
    unwindBindings(mark);
    return lastMin < min ? lastMin : min;
  };
  const visitPure = (node: Expression, depth: number): number => {
    switch (node.kind) {
      case "Number":
      case "Decimal":
      case "String":
      case "ExceptAt":
        return PURE_INF;
      case "Identifier":
        if (node.resolution?.kind === "Local") {
          const boundDepth = scope.get(node.name);
          return boundDepth !== undefined && boundDepth > 0 ? boundDepth : PURE_INF;
        }
        return PURE_INF;
      case "OperatorReference": {
        const boundDepth = scope.get(node.operator);
        return boundDepth !== undefined && boundDepth > 0 ? boundDepth : PURE_INF;
      }
      case "Apply": {
        let min = PURE_INF;
        if (node.resolution?.kind === "Local") {
          const boundDepth = scope.get(node.operator);
          if (boundDepth !== undefined && boundDepth > 0) min = boundDepth;
        }
        const args = node.args;
        for (let index = 0; index < args.length; index++) {
          const childMin = visitPure(args[index], depth);
          if (childMin < min) min = childMin;
        }
        return min;
      }
      case "If":
      case "Let":
        return visitPureBranches(node, depth);
      case "FieldAccess":
        return visitPure(node.record, depth);
      case "Tuple":
      case "SetEnumeration": {
        let min = PURE_INF;
        const elements = node.elements;
        for (let index = 0; index < elements.length; index++) {
          const childMin = visitPure(elements[index], depth);
          if (childMin < min) min = childMin;
        }
        return min;
      }
      case "Record":
      case "RecordSet": {
        let min = PURE_INF;
        const fields = node.fields;
        for (let index = 0; index < fields.length; index++) {
          const childMin = visitPure(fields[index].value, depth);
          if (childMin < min) min = childMin;
        }
        return min;
      }
      case "And":
      case "Or": {
        let min = PURE_INF;
        const operands = node.operands;
        for (let index = 0; index < operands.length; index++) {
          const childMin = visitPure(operands[index], depth);
          if (childMin < min) min = childMin;
        }
        return min;
      }
      case "FunctionApplication": {
        let min = visitPure(node.function, depth);
        const args = node.args;
        for (let index = 0; index < args.length; index++) {
          const childMin = visitPure(args[index], depth);
          if (childMin < min) min = childMin;
        }
        return min;
      }
      case "Case": {
        let min = PURE_INF;
        const arms = node.arms;
        for (let index = 0; index < arms.length; index++) {
          const condMin = visitPure(arms[index].condition, depth);
          if (condMin < min) min = condMin;
          const armMin = visitPure(arms[index].body, depth);
          if (armMin < min) min = armMin;
        }
        if (node.other !== undefined) {
          const otherMin = visitPure(node.other, depth);
          if (otherMin < min) min = otherMin;
        }
        return min;
      }
      case "Lambda": {
        const mark = savedNames.length;
        const innerDepth = depth + 1;
        for (let index = 0; index < node.params.length; index++) {
          pushPureBinding(node.params[index], innerDepth);
        }
        const bodyMin = visitPure(node.body, innerDepth);
        unwindBindings(mark);
        return bodyMin <= depth ? bodyMin : PURE_INF;
      }
      case "FunctionConstruction": {
        let setMin = PURE_INF;
        const bounds = node.bounds;
        for (let index = 0; index < bounds.length; index++) {
          const boundMin = visitPure(bounds[index].set, depth);
          if (boundMin < setMin) setMin = boundMin;
        }
        const mark = savedNames.length;
        const innerDepth = depth + 1;
        const names = getBoundNames(bounds);
        for (let index = 0; index < names.length; index++) {
          pushPureBinding(names[index], innerDepth);
        }
        const bodyMin = visitPure(node.body, innerDepth);
        unwindBindings(mark);
        if (bodyMin <= depth) parameterBodies.add(node.body);
        const bodyOuter = bodyMin <= depth ? bodyMin : PURE_INF;
        return bodyOuter < setMin ? bodyOuter : setMin;
      }
      case "SetFilter": {
        const setMin = visitPure(node.bound.set, depth);
        const mark = savedNames.length;
        const innerDepth = depth + 1;
        const names = getBoundNames([node.bound]);
        for (let index = 0; index < names.length; index++) {
          pushPureBinding(names[index], innerDepth);
        }
        const predMin = visitPure(node.predicate, innerDepth);
        unwindBindings(mark);
        if (setMin <= depth || predMin <= depth) parameterBodies.add(node.predicate);
        const predOuter = predMin <= depth ? predMin : PURE_INF;
        return predOuter < setMin ? predOuter : setMin;
      }
      case "Forall":
      case "Exists":
        return visitPureBounds(node.bounds, node.body, depth);
      case "SetMap":
        return visitPureBounds(node.bounds, node.expression, depth);
      case "Choose":
        return node.set
          ? visitPureBounds([{ pattern: node.pattern, set: node.set }], node.body, depth)
          : visitPure(node.body, depth);
      default: {
        const prevDepth = pureChildDepth;
        const prevMin = pureChildMin;
        pureChildDepth = depth;
        pureChildMin = PURE_INF;
        forEachChild(node, visitPureChild);
        const result = pureChildMin;
        pureChildDepth = prevDepth;
        pureChildMin = prevMin;
        return result;
      }
    }
  };
  const visitPureDefinition = (definition: Definition, depth: number): number => {
    if (definition.kind !== "Function") {
      const mark = savedNames.length;
      const innerDepth = depth + 1;
      for (let index = 0; index < definition.params.length; index++) {
        pushPureBinding(definition.params[index].name, innerDepth);
      }
      const bodyMin = visitPure(definition.body, innerDepth);
      unwindBindings(mark);
      return bodyMin <= depth ? bodyMin : PURE_INF;
    }
    const fnMark = savedNames.length;
    pushBinding(definition.name, 0);
    if (hasPureOuterReach([definition.body])) parameterBodies.add(definition.body);
    unwindBindings(fnMark);
    let setMin = PURE_INF;
    const bounds = definition.bounds;
    for (let index = 0; index < bounds.length; index++) {
      const boundMin = visitPure(bounds[index].set, depth);
      if (boundMin < setMin) setMin = boundMin;
    }
    const mark = savedNames.length;
    const innerDepth = depth + 1;
    const names = getBoundNames(bounds);
    for (let index = 0; index < names.length; index++) {
      pushPureBinding(names[index], innerDepth);
    }
    const bodyMin = visitPure(definition.body, innerDepth);
    unwindBindings(mark);
    const bodyOuter = bodyMin <= depth ? bodyMin : PURE_INF;
    return bodyOuter < setMin ? bodyOuter : setMin;
  };
  const isStreamedDefinition = (id: number) => (effectRows.rows[id * words] & STREAMED) !== 0;
  const visitBody = (definition: Definition, isEffectful: boolean, isStreamed: boolean) => {
    if (!environment.bodyValues.has(definition.body)) {
      if (!isEffectful && !isStreamed) {
        visitPureDefinition(definition, 0);
      } else {
        visitDefinition(definition, isEffectful, isStreamed);
      }
    }
  };
  const getReachedDef = getLazyArrayGetter(definitions) ?? ((index: number) => definitions[index]);
  for (let id = 0; id < definitions.length; id++) {
    if (isEffectfulDefinition(id)) {
      visitBody(getReachedDef(id), true, isStreamedDefinition(id));
    }
  }
  for (const assumption of assumptions) {
    visit(assumption, hasEffect([assumption]), hasStream([assumption]));
  }
  const isEveryBodyWalked = hasEffectfulValue;
  const walked = { parameterBodies, streamedBodies };
  let walkedCount = 0;
  const deferredGroups: {
    bodies: DeferredBodyGroup;
    pending: Map<Definition, boolean>;
    cursor: number;
    lazyBase: number;
    lazyEnd: number;
  }[] = [];
  const deferredByBodies = new Map<
    DeferredBodyGroup,
    {
      bodies: DeferredBodyGroup;
      pending: Map<Definition, boolean>;
      cursor: number;
      lazyBase: number;
      lazyEnd: number;
    }
  >();
  const skipLazyGroup = effectRows.lazyGroup;
  const skipLazyBase = skipLazyGroup !== undefined ? (effectRows.lazyBase ?? -1) : -1;
  const skipLazyEnd = skipLazyGroup !== undefined ? (effectRows.lazyEnd ?? -1) : -1;
  const skipLazyExtraIds = effectRows.lazyExtraIds;
  const walkOneId = (id: number) => {
    if (isEffectfulDefinition(id)) return;
    const isStreamed = isStreamedDefinition(id);
    if (isEveryBodyWalked || isStreamed) {
      if ((effectRows.local[id * words] & NO_BODY_CONSTRUCT) !== 0 && !isStreamed) {
        return;
      }
      const definition = getReachedDef(id);
      if (getBuiltBody(definition) === undefined) {
        const lazyBodies = getDeferredBodyGroup(definition);
        if (lazyBodies !== undefined) {
          let group = deferredByBodies.get(lazyBodies);
          if (group === undefined) {
            group = {
              bodies: lazyBodies,
              pending: new Map(),
              cursor: lazyBodies.built?.length ?? 0,
              lazyBase: -1,
              lazyEnd: -1,
            };
            deferredByBodies.set(lazyBodies, group);
            deferredGroups.push(group);
          }
          group.pending.set(definition, isStreamed);
          return;
        }
      }
      visitBody(definition, false, isStreamed);
    }
  };
  return {
    bodies: varyingBodies,
    hasEffectfulValue,
    getWalked: () => {
      for (; walkedCount < definitions.length; walkedCount++) {
        if (
          skipLazyGroup !== undefined &&
          walkedCount === skipLazyBase &&
          skipLazyEnd > skipLazyBase
        ) {
          let group = deferredByBodies.get(skipLazyGroup);
          if (group === undefined) {
            group = {
              bodies: skipLazyGroup,
              pending: new Map(),
              cursor: 0,
              lazyBase: skipLazyBase,
              lazyEnd: skipLazyEnd,
            };
            deferredByBodies.set(skipLazyGroup, group);
            deferredGroups.push(group);
          } else {
            group.lazyBase = skipLazyBase;
            group.lazyEnd = skipLazyEnd;
            group.cursor = 0;
          }
          if (skipLazyExtraIds !== undefined) {
            for (let i = 0; i < skipLazyExtraIds.length; i++) {
              walkOneId(skipLazyExtraIds[i]);
            }
          }
          walkedCount = skipLazyEnd - 1;
          continue;
        }
        walkOneId(walkedCount);
      }
      for (let index = 0; index < deferredGroups.length; index++) {
        const group = deferredGroups[index];
        const built = group.bodies.built;
        if (built === undefined || group.cursor >= built.length) continue;
        const pending = group.pending;
        const lazyBase = group.lazyBase;
        const lazyEnd = group.lazyEnd;
        for (; group.cursor < built.length; group.cursor++) {
          const builtDefinition = built[group.cursor];
          const isStreamed = pending.get(builtDefinition);
          if (isStreamed !== undefined) {
            pending.delete(builtDefinition);
            visitBody(builtDefinition, false, isStreamed);
          } else if (lazyBase >= 0) {
            const id = effectRows.ids.get(builtDefinition);
            if (id !== undefined && id >= lazyBase && id < lazyEnd && !isEffectfulDefinition(id)) {
              const streamed = isStreamedDefinition(id);
              if (
                streamed ||
                (isEveryBodyWalked && (effectRows.local[id * words] & NO_BODY_CONSTRUCT) === 0)
              ) {
                visitBody(builtDefinition, false, streamed);
              }
            }
          }
        }
      }
      return walked;
    },
  };
};

export const isConstantLevel = (definition: Definition, environment: Environment) =>
  (getRowFlags(definition, environment) & STARTUP_MASK) === 0;

export const isEvaluatedAtStartup = (definition: Definition, environment: Environment) =>
  (getRowFlags(definition, environment) & ABOVE_CONSTANT_BOUND) === 0;

export const isReevaluationShown = (definition: Definition, environment: Environment) =>
  (getRowFlags(definition, environment) & (REEVALUATION_SHOWN | STARTUP_MASK)) !== 0;

const EFFECT_FLAGS = {
  any: IMPURE,
  repeated: REPEATED_EFFECT,
  streamed: STREAMED,
  replayed: EFFECT_MASK,
  varying: EFFECT_MASK,
  reevaluated: IMPURE | RANDOM,
  rethrown: REPEATED_EFFECT | RANDOM | TLC_EVAL | LEVEL_READ,
  traced: TRACE_READ,
  leveled: LEVEL_READ,
  tlcEval: TLC_EVAL,
  nonPrintEffect: NON_PRINT_EFFECT | RANDOM | LEVEL_READ | TRACE_READ,
};

export const isExpressionImpure = (
  expressions: Expression[],
  environment: Environment,
  effect: keyof typeof EFFECT_FLAGS,
) => (getExpressionsRow(expressions, environment)[0] & EFFECT_FLAGS[effect]) !== 0;

export const hasEffectfulDefinition = (environment: Environment) => environment.facts.hasEffectful;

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
  ((environment.facts.getLetEffects(definition) ?? getRowFlags(definition, environment)) &
    EFFECT_FLAGS[effect]) !==
  0;

export const isDefinitionVarying = (definition: Definition, environment: Environment) =>
  environment.facts.isVaryingBody(definition.body) ||
  isImpureDefinition(definition, environment, "varying");

export const isDefinitionStreamed = (definition: Definition, environment: Environment) =>
  environment.facts.isStreamedBody(definition.body) ||
  isImpureDefinition(definition, environment, "streamed");

const hasDirectTlcEval = (expression: Expression, environment: Environment): boolean => {
  const hasSubstitutions = environment.substitutions.size > 0;
  const visit = (node: Expression): boolean => {
    const name = getReferencedName(node);
    if (name !== undefined && !isLocallyResolved(node)) {
      const target = hasSubstitutions ? (environment.substitutions.get(name) ?? name) : name;
      if (getAnalyzedDefinition(environment, target) === undefined) {
        const builtinName = environment.builtins.get(target)?.name ?? target;
        if (builtinName === "TLCEval") return true;
      }
    }
    if (node.kind === "Identifier") {
      const substitute = environment.boundSubstitutions.references.get(node);
      if (substitute !== undefined && visit(substitute)) return true;
    }
    if (node.kind === "Selection") return visit(node.expression);
    return someChild(node, visit);
  };
  return visit(expression);
};

export const isTlcEvalReached = (expression: Expression, environment: Environment) =>
  environment.facts.hasTlcEval
    ? (getExpressionsRow([expression], environment)[0] & TLC_EVAL) !== 0
    : hasDirectTlcEval(expression, environment);

export const isDefinitionTlcEval = (definition: Definition, environment: Environment) =>
  isImpureDefinition(definition, environment, "tlcEval");

export const hasShownExcept = (definition: Definition, environment: Environment) =>
  environment.facts.getShownExcept(definition);

export const getDefinitionLevel = (definition: Definition, environment: Environment) => {
  const flags = getRowFlags(definition, environment) & TEMPORAL_LEVEL_FLAGS;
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

export const isActionLevel = (expression: Expression, environment: Environment) =>
  (getExpressionsRow([expression], environment)[0] & ACTION_LEVEL_FLAGS) === ACTION_LEVEL_FLAGS;

const UNSAFE_OPERATOR_FLAGS = 64 | 128 | READS_IMPURE | IMPURE | RANDOM;

export const isPureStateOperator = (closure: Closure, environment: Environment) => {
  const flags =
    closure.definition === undefined || environment.bodyValues.has(closure.body)
      ? getExpressionsRow([closure.body], environment)[0]
      : getRowFlags(closure.definition, environment);
  return (flags & UNSAFE_OPERATOR_FLAGS) === 0;
};

export const isNonconstantOperator = (closure: Closure, environment: Environment) =>
  closure.definition === undefined || environment.bodyValues.has(closure.body)
    ? isNonconstant(closure.body, environment)
    : (getRowFlags(closure.definition, environment) & NONCONSTANT) !== 0;
