import {
  isRecursiveConstruction,
  type Bound,
  type Definition,
  type Expression,
  type Module,
} from "./ast";
import {
  addArgumentParam,
  AND_LEVELS,
  APPLY_LEVELS,
  type ArgumentParams,
  BOUNDED_CHOOSE_LEVELS,
  CASE_LEVELS,
  EXCEPT_LEVELS,
  EXISTS_LEVELS,
  FCN_CONSTRUCTOR_LEVELS,
  FORALL_LEVELS,
  getArgumentKey,
  getMaxLevel,
  getWeight,
  IF_LEVELS,
  NO_REQUIRED_LEIBNIZ_ARGS,
  type OperatorLevels,
  OR_LEVELS,
  PAIR_LEVELS,
  parseArgumentKey,
  putArgConstraint,
  RCD_CONSTRUCTOR_LEVELS,
  SELECT_LEVELS,
  SEQ_LEVELS,
  SET_ENUMERATE_LEVELS,
  SET_OF_ALL_LEVELS,
  SUBSET_OF_LEVELS,
  TEMPORAL_LEVEL,
  TUPLE_LEVELS,
  UNBOUNDED_CHOOSE_LEVELS,
} from "./levels";
import { isDeserializer, isWideString } from "./dependencies";
import { CORE_SYMBOLS, LOCAL_RESOLUTION, type Symbols } from "./resolve";
import { CODE_KINDS, type CodeNode, type CodeStore } from "./typescript/spec/code-store";
import { LOCAL_KEY, type StoredBodies, type StoredResolution } from "./typescript/spec/code-tree";

export interface PlainContext {
  imported: Symbols;
  getKey: (name: string) => string;
  getLevels: (name: string) => OperatorLevels | "declared" | undefined;
}

interface Local {
  name: string;
  data: PlainData;
}

interface PlainData {
  params: number;
  all: number;
  nonLeibniz: number;
  applied: number;
}

const NO_APPLIED = -1;

const EMPTY_DATA: PlainData = { params: 0, all: 0, nonLeibniz: 0, applied: NO_APPLIED };

const NO_ARGUMENTS: Expression[] = [];

const NO_PARAMS: ReadonlySet<string> = new Set();

const NO_INDEXES: ReadonlySet<number> = new Set();

const NO_LEVELS: readonly number[] = [];

const getExceptAt = (parts: readonly PlainData[]) =>
  parts.reduce(
    (union, part) => ({
      params: union.params | part.params,
      all: union.all | part.all,
      nonLeibniz: 0,
      applied: NO_APPLIED,
    }),
    EMPTY_DATA,
  );

const toNames = (names: string[]) => (names.length === 0 ? NO_PARAMS : new Set(names));

const MAX_PARAMS = 30;

const PLAIN_KINDS = new Set(["Definition", "Builtin", "Constant"]);

const hasFormal = (callee: OperatorLevels, name: string) => {
  for (let index = 0; index < callee.formals.length; index++) {
    if (callee.formals[index].name === name) return true;
  }
  return false;
};

export const checkPlainModule = (
  module: Module,
  context: PlainContext,
  isPrefix = false,
  stored?: StoredBodies,
):
  | {
      levels: OperatorLevels[];
      isWide: boolean;
      hasQualifiedKey: boolean;
      resolution: StoredResolution | undefined;
    }
  | undefined => {
  if (
    module.constants.length > 0 ||
    module.variables.length > 0 ||
    module.instances.length > 0 ||
    module.assumptions.length > 0 ||
    module.theorems.length > 0 ||
    module.uses.length > 0 ||
    module.modules.length > 0 ||
    module.units.some((unit) => unit.kind !== "Definition")
  ) {
    return undefined;
  }
  const bits = new Map<string, number>();
  const names: string[] = [];
  const getBit = (name: string) => {
    const found = bits.get(name);
    const bit = found ?? bits.size;
    if (found === undefined) {
      names[bit] = name;
      bits.set(name, bit);
    }
    return bit < MAX_PARAMS ? bit : undefined;
  };
  const own = new Map<string, OperatorLevels>();
  let isWide = false;
  const levels: OperatorLevels[] = [];
  const referenceExpressions: (Expression & { kind: "Identifier" | "Apply" })[] = [];
  const referenceKeys: string[] = [];
  const locals: Local[] = [];
  const maxima = new Uint8Array(MAX_PARAMS);
  let constrained = 0;
  let argConstraints = new Map<string, number>();
  let argParams: ArgumentParams = new Map();
  const isNameFree = (name: string) =>
    !own.has(name) && !context.imported.has(name) && locals.every((local) => local.name !== name);
  // Binds a name, or fails where it's bound already, as SANY reports.
  const bind = (name: string, data: PlainData) => {
    if (!isNameFree(name)) return false;
    locals.push({ name, data });
    return true;
  };
  const constrain = (params: number, maximum: number) => {
    constrained |= params;
    for (let rest = params; rest !== 0; rest &= rest - 1) {
      const bit = 31 - Math.clz32(rest & -rest);
      maxima[bit] = Math.min(maxima[bit], maximum);
    }
  };
  const getBits = (items: ReadonlySet<string>) => {
    if (items.size === 0) return 0;
    let found = 0;
    for (const item of items) {
      const bit = getBit(item);
      if (bit === undefined) return undefined;
      found |= 1 << bit;
    }
    return found;
  };
  const getCalleeParams = (callee: OperatorLevels) => {
    const params = getBits(callee.params);
    if (params === undefined) return undefined;
    if (callee.constraints.size === 0) return params;
    for (const [name, level] of callee.constraints) {
      const bit = getBit(name);
      if (bit === undefined) return undefined;
      constrained |= 1 << bit;
      maxima[bit] = Math.min(maxima[bit], level);
    }
    return params;
  };
  const isPlainCallee = (callee: OperatorLevels) =>
    callee.level === 0 &&
    callee.isCorrect &&
    callee.formals.every((formal) => formal.arity === 0) &&
    callee.nonLeibniz.size === 0 &&
    callee.requiredLeibnizArgs.size === 0 &&
    callee.conditions.size === 0;
  const addArgumentLevels = (callee: OperatorLevels, operands: PlainData[]) => {
    for (const [key, value] of callee.argConstraints) putArgConstraint(argConstraints, key, value);
    for (const [key, parameter] of callee.argParams) {
      const index = callee.formals.findIndex((formal) => formal.name === parameter.param);
      if (index === -1) {
        if (!argParams.has(key)) argParams.set(key, parameter);
        continue;
      }
      putArgConstraint(argConstraints, getArgumentKey(parameter.operator, parameter.index), 0);
      for (let rest = operands[index].params; rest !== 0; rest &= rest - 1) {
        const bit = 31 - Math.clz32(rest & -rest);
        addArgumentParam(argParams, parameter.operator, parameter.index, names[bit]);
      }
    }
  };
  const resolveGlobal = (
    name: string,
    arity: number,
  ): OperatorLevels | { bit: number } | undefined => {
    const ownLevels = own.get(name);
    if (ownLevels) return ownLevels.formals.length === arity ? ownLevels : undefined;
    const symbol = context.imported.get(name);
    if (
      symbol === undefined ||
      symbol.arity !== arity ||
      name.includes("!") ||
      !PLAIN_KINDS.has(symbol.kind)
    ) {
      return undefined;
    }
    const resolved = context.getLevels(name);
    if (resolved === undefined) return undefined;
    if (resolved !== "declared") return isPlainCallee(resolved) ? resolved : undefined;
    if (arity > 0) return undefined;
    const bit = getBit(symbol.key);
    return bit === undefined ? undefined : { bit };
  };
  const apply = (
    callee: OperatorLevels,
    operands: PlainData[],
    ranges: PlainData[],
  ): PlainData | undefined => {
    const calleeParams = getCalleeParams(callee);
    const all = getBits(callee.allParams);
    const nonLeibniz = getBits(callee.nonLeibnizParams);
    let calleeApplied = 0;
    if (callee.appliedParams !== undefined && callee.appliedParams.size > 0) {
      for (const param of callee.appliedParams) {
        if (hasFormal(callee, param)) continue;
        const bit = getBit(param);
        if (bit === undefined) return undefined;
        calleeApplied |= 1 << bit;
      }
    }
    if (calleeParams === undefined || all === undefined || nonLeibniz === undefined) {
      return undefined;
    }
    let params = calleeParams;
    const data = { params: 0, all, nonLeibniz, applied: NO_APPLIED };
    let applied = callee.appliedParams === undefined ? calleeParams : calleeApplied;
    let isApplied = callee.appliedParams !== undefined;
    for (let index = 0; index < operands.length; index++) {
      const operand = operands[index];
      if (getWeight(callee, index) === 1) params |= operand.params;
      constrain(operand.params, getMaxLevel(callee, index));
      data.all |= operand.all;
      data.nonLeibniz |= operand.nonLeibniz;
      const formal = callee.formals[index];
      const isAppliedAt =
        formal === undefined || callee.appliedParams === undefined
          ? getWeight(callee, index) === 1
          : callee.appliedParams.has(formal.name);
      if (!isAppliedAt) continue;
      applied |= operand.applied === NO_APPLIED ? operand.params : operand.applied;
      if (operand.applied !== NO_APPLIED) isApplied = true;
    }
    for (let index = 0; index < ranges.length; index++) {
      const range = ranges[index];
      params |= range.params;
      data.all |= range.all;
      data.nonLeibniz |= range.nonLeibniz;
      applied |= range.applied === NO_APPLIED ? range.params : range.applied;
      if (range.applied !== NO_APPLIED) isApplied = true;
    }
    data.params = params;
    data.applied = isApplied ? applied : NO_APPLIED;
    if (callee.argConstraints.size > 0 || callee.argParams.size > 0) {
      addArgumentLevels(callee, operands);
    }
    return data;
  };
  const walkEach = (expressions: Expression[], isInExcept: boolean) => {
    const operands: PlainData[] = [];
    for (let index = 0; index < expressions.length; index++) {
      const operand = walk(expressions[index], isInExcept);
      if (operand === undefined) return undefined;
      operands.push(operand);
    }
    return operands;
  };
  const walkAll = (expressions: Expression[], callee: OperatorLevels, isInExcept: boolean) => {
    const operands = walkEach(expressions, isInExcept);
    return operands && apply(callee, operands, []);
  };
  const walkBound = (
    callee: OperatorLevels,
    expressions: Expression[],
    sets: Expression[],
    innerNames: (string | undefined)[],
    isInExcept: boolean,
  ) => {
    const ranges = walkEach(sets, isInExcept);
    if (ranges === undefined) return undefined;
    const depth = locals.length;
    const isBound = innerNames.every((name) => name !== undefined && bind(name, EMPTY_DATA));
    const operands = isBound ? walkEach(expressions, isInExcept) : undefined;
    locals.length = depth;
    return operands && apply(callee, operands, ranges);
  };
  const getNames = (bounds: Bound[]) =>
    bounds.map((bound) => (bound.pattern.kind === "Name" ? bound.pattern.name : undefined));
  let exceptAt = EMPTY_DATA;
  let isStoredKeyQualified = false;
  let hasStoredQualifiedKey = false;
  const walk = (expression: Expression, isInExcept: boolean): PlainData | undefined => {
    switch (expression.kind) {
      case "Number":
        return EMPTY_DATA;
      case "String":
        if (isWideString(expression.value)) isWide = true;
        return EMPTY_DATA;
      case "ExceptAt":
        return isInExcept ? exceptAt : undefined;
      case "Identifier":
      case "Apply": {
        const name = expression.kind === "Identifier" ? expression.name : expression.operator;
        if (expression.kind === "Apply" && isDeserializer(name)) isWide = true;
        const args = expression.kind === "Identifier" ? NO_ARGUMENTS : expression.args;
        for (let index = locals.length - 1; index >= 0; index--) {
          if (locals[index].name !== name) continue;
          if (args.length > 0) return undefined;
          expression.resolution = LOCAL_RESOLUTION;
          return locals[index].data;
        }
        const resolved = resolveGlobal(name, args.length);
        if (resolved === undefined) return undefined;
        referenceExpressions.push(expression);
        referenceKeys.push(
          own.has(name) ? context.getKey(name) : (context.imported.get(name)?.key ?? name),
        );
        if (!("bit" in resolved)) return walkAll(args, resolved, isInExcept);
        const bit = 1 << resolved.bit;
        return { params: bit, all: bit, nonLeibniz: 0, applied: NO_APPLIED };
      }
      case "And":
      case "Or":
        return walkAll(
          expression.operands,
          expression.kind === "And" ? AND_LEVELS : OR_LEVELS,
          isInExcept,
        );
      case "If":
        return walkAll(
          [expression.condition, expression.consequent, expression.alternative],
          IF_LEVELS,
          isInExcept,
        );
      case "Case":
        return walkAll(
          [
            ...expression.arms.flatMap((arm) => [arm.condition, arm.body]),
            ...(expression.other ? [expression.other] : []),
          ],
          CASE_LEVELS,
          isInExcept,
        );
      case "Let": {
        if (expression.recursive !== undefined || expression.instances !== undefined) {
          return undefined;
        }
        const depth = locals.length;
        const isBound = expression.definitions.every((inner) => {
          if (inner.kind !== "Operator" || inner.params.length > 0) return false;
          const data = walk(inner.body, isInExcept);
          return data !== undefined && bind(inner.name, data);
        });
        const body = isBound ? walk(expression.body, isInExcept) : undefined;
        locals.length = depth;
        return body;
      }
      case "Forall":
      case "Exists":
        return walkBound(
          expression.kind === "Forall" ? FORALL_LEVELS : EXISTS_LEVELS,
          [expression.body],
          expression.bounds.map((bound) => bound.set),
          getNames(expression.bounds),
          isInExcept,
        );
      case "Choose":
        return walkBound(
          expression.set ? BOUNDED_CHOOSE_LEVELS : UNBOUNDED_CHOOSE_LEVELS,
          [expression.body],
          expression.set ? [expression.set] : [],
          getNames([{ pattern: expression.pattern, set: expression.body }]),
          isInExcept,
        );
      case "SetEnumeration":
        return walkAll(expression.elements, SET_ENUMERATE_LEVELS, isInExcept);
      case "Tuple":
        return walkAll(expression.elements, TUPLE_LEVELS, isInExcept);
      case "SetFilter":
        return walkBound(
          SUBSET_OF_LEVELS,
          [expression.predicate],
          [expression.bound.set],
          getNames([expression.bound]),
          isInExcept,
        );
      case "SetMap":
        return walkBound(
          SET_OF_ALL_LEVELS,
          [expression.expression],
          expression.bounds.map((bound) => bound.set),
          getNames(expression.bounds),
          isInExcept,
        );
      case "FunctionConstruction":
        return isRecursiveConstruction(expression)
          ? undefined
          : walkBound(
              FCN_CONSTRUCTOR_LEVELS,
              [expression.body],
              expression.bounds.map((bound) => bound.set),
              getNames(expression.bounds),
              isInExcept,
            );
      case "Record":
        if (
          expression.fields.some((field, index) =>
            expression.fields.slice(0, index).some((earlier) => earlier.name === field.name),
          )
        ) {
          return undefined;
        }
        return walkAll(
          expression.fields.map((field) => field.value),
          RCD_CONSTRUCTOR_LEVELS,
          isInExcept,
        );
      case "Except": {
        const applied = walk(expression.function, isInExcept);
        if (applied === undefined) return undefined;
        const parts = [applied];
        for (const update of expression.updates) {
          const steps: PlainData[] = [];
          for (const step of update.path) {
            const data =
              step.kind === "Field"
                ? EMPTY_DATA
                : step.args.length === 1
                  ? walk(step.args[0], isInExcept)
                  : walkAll(step.args, TUPLE_LEVELS, isInExcept);
            if (data === undefined) return undefined;
            steps.push(data);
          }
          const path = apply(SEQ_LEVELS, steps, []);
          const outer = exceptAt;
          exceptAt = getExceptAt(parts);
          const value = walk(update.value, true);
          exceptAt = outer;
          if (path === undefined || value === undefined) return undefined;
          const pair = apply(PAIR_LEVELS, [path, value], []);
          if (pair === undefined) return undefined;
          parts.push(pair);
        }
        return apply(EXCEPT_LEVELS, parts, []);
      }
      case "FunctionApplication": {
        if (expression.args.length === 0) return undefined;
        const applied = walk(expression.function, isInExcept);
        const args =
          expression.args.length === 1
            ? walk(expression.args[0], isInExcept)
            : walkAll(expression.args, TUPLE_LEVELS, isInExcept);
        return applied && args && apply(APPLY_LEVELS, [applied, args], []);
      }
      case "FieldAccess": {
        const record = walk(expression.record, isInExcept);
        return record && apply(SELECT_LEVELS, [record, EMPTY_DATA], []);
      }
      default:
        return undefined;
    }
  };
  const keys = stored === undefined ? undefined : new Int32Array(stored.store.size);
  const keyTexts: string[] = [];
  const keyNumbers = new Map<string, number>();
  const getKeyNumber = (key: string) => {
    const known = keyNumbers.get(key);
    if (known !== undefined) return known;
    keyTexts.push(key);
    keyNumbers.set(key, keyTexts.length);
    return keyTexts.length;
  };
  // A node that two scopes share resolves in neither, so its definitions walk their trees.
  const keepKey = (node: CodeNode, key: number) => {
    if (keys === undefined || (keys[node] !== 0 && keys[node] !== key)) return false;
    keys[node] = key;
    return true;
  };
  const walkStoredRange = (store: CodeStore, start: number, end: number, isInExcept: boolean) => {
    const operands: PlainData[] = [];
    for (let slot = start; slot < end; slot++) {
      const operand = walkStored(store, store.operands[slot], isInExcept);
      if (operand === undefined) return undefined;
      operands.push(operand);
    }
    return operands;
  };
  const walkStoredAll = (
    store: CodeStore,
    start: number,
    end: number,
    callee: OperatorLevels,
    isInExcept: boolean,
  ) => {
    const operands = walkStoredRange(store, start, end, isInExcept);
    return operands && apply(callee, operands, []);
  };
  const walkStoredBound = (
    store: CodeStore,
    callee: OperatorLevels,
    node: CodeNode,
    isInExcept: boolean,
  ) => {
    const first = store.firsts[node];
    const end = first + store.counts[node] - 1;
    const ranges: PlainData[] = [];
    for (let slot = first; slot < end; slot++) {
      const range = walkStored(store, store.getOperand(store.operands[slot], 0), isInExcept);
      if (range === undefined) return undefined;
      ranges.push(range);
    }
    const depth = locals.length;
    let isBound = true;
    for (let slot = first; slot < end && isBound; slot++) {
      isBound = bind(store.getName(store.operands[slot]), EMPTY_DATA);
    }
    const body = isBound ? walkStored(store, store.operands[end], isInExcept) : undefined;
    locals.length = depth;
    return body && apply(callee, [body], ranges);
  };
  const walkStored = (
    store: CodeStore,
    node: CodeNode,
    isInExcept: boolean,
  ): PlainData | undefined => {
    const first = store.firsts[node];
    const count = store.counts[node];
    switch (store.kinds[node]) {
      case CODE_KINDS.Number:
        return EMPTY_DATA;
      case CODE_KINDS.String:
        if (isWideString(store.getName(node))) isWide = true;
        return EMPTY_DATA;
      case CODE_KINDS.ExceptAt:
        return isInExcept ? exceptAt : undefined;
      case CODE_KINDS.Identifier:
      case CODE_KINDS.Apply: {
        const name = store.getName(node);
        const isApply = store.kinds[node] === CODE_KINDS.Apply;
        if (isApply && isDeserializer(name)) isWide = true;
        const arity = isApply ? count : 0;
        for (let index = locals.length - 1; index >= 0; index--) {
          if (locals[index].name !== name) continue;
          if (arity > 0 || !keepKey(node, LOCAL_KEY)) return undefined;
          return locals[index].data;
        }
        const resolved = resolveGlobal(name, arity);
        if (resolved === undefined) return undefined;
        const key = own.has(name)
          ? context.getKey(name)
          : (context.imported.get(name)?.key ?? name);
        if (!keepKey(node, getKeyNumber(key))) return undefined;
        isStoredKeyQualified ||= key.includes("!");
        if (!("bit" in resolved))
          return walkStoredAll(store, first, first + arity, resolved, isInExcept);
        const bit = 1 << resolved.bit;
        return { params: bit, all: bit, nonLeibniz: 0, applied: NO_APPLIED };
      }
      case CODE_KINDS.If:
        return walkStoredAll(store, first, first + 3, IF_LEVELS, isInExcept);
      case CODE_KINDS.Case:
        return walkStoredAll(store, first, first + count, CASE_LEVELS, isInExcept);
      case CODE_KINDS.Let: {
        const depth = locals.length;
        let isBound = true;
        for (let slot = first; slot < first + count - 1 && isBound; slot++) {
          const inner = store.operands[slot];
          const data =
            store.counts[inner] === 1
              ? walkStored(store, store.getOperand(inner, 0), isInExcept)
              : undefined;
          isBound = data !== undefined && bind(store.getName(inner), data);
        }
        const body = isBound
          ? walkStored(store, store.operands[first + count - 1], isInExcept)
          : undefined;
        locals.length = depth;
        return body;
      }
      case CODE_KINDS.Tuple:
      case CODE_KINDS.SetEnumeration:
        return walkStoredAll(
          store,
          first,
          first + count,
          store.kinds[node] === CODE_KINDS.Tuple ? TUPLE_LEVELS : SET_ENUMERATE_LEVELS,
          isInExcept,
        );
      case CODE_KINDS.Units:
        return apply(
          TUPLE_LEVELS,
          Array.from({ length: store.getName(node).length }, () => EMPTY_DATA),
          [],
        );
      case CODE_KINDS.FunctionConstruction:
        return walkStoredBound(store, FCN_CONSTRUCTOR_LEVELS, node, isInExcept);
      case CODE_KINDS.Exists:
        return walkStoredBound(store, EXISTS_LEVELS, node, isInExcept);
      case CODE_KINDS.Record: {
        const fields = new Set<string>();
        for (let slot = first; slot < first + count; slot++) {
          const field = store.getName(store.operands[slot]);
          if (fields.has(field)) return undefined;
          fields.add(field);
        }
        const values: PlainData[] = [];
        for (let slot = first; slot < first + count; slot++) {
          const value = walkStored(store, store.getOperand(store.operands[slot], 0), isInExcept);
          if (value === undefined) return undefined;
          values.push(value);
        }
        return apply(RCD_CONSTRUCTOR_LEVELS, values, []);
      }
      case CODE_KINDS.Except: {
        const applied = walkStored(store, store.operands[first], isInExcept);
        if (applied === undefined) return undefined;
        const parts = [applied];
        for (let slot = first + 1; slot < first + count; slot++) {
          const update = store.operands[slot];
          const pathLength = store.counts[update] - 1;
          const steps: PlainData[] = [];
          for (let position = 0; position < pathLength; position++) {
            const step = store.getOperand(update, position);
            const stepFirst = store.firsts[step];
            const data =
              store.kinds[step] === CODE_KINDS.FieldStep
                ? EMPTY_DATA
                : store.counts[step] === 1
                  ? walkStored(store, store.operands[stepFirst], isInExcept)
                  : walkStoredAll(
                      store,
                      stepFirst,
                      stepFirst + store.counts[step],
                      TUPLE_LEVELS,
                      isInExcept,
                    );
            if (data === undefined) return undefined;
            steps.push(data);
          }
          const path = apply(SEQ_LEVELS, steps, []);
          const outer = exceptAt;
          exceptAt = getExceptAt(parts);
          const value = walkStored(store, store.getOperand(update, pathLength), true);
          exceptAt = outer;
          if (path === undefined || value === undefined) return undefined;
          const pair = apply(PAIR_LEVELS, [path, value], []);
          if (pair === undefined) return undefined;
          parts.push(pair);
        }
        return apply(EXCEPT_LEVELS, parts, []);
      }
      case CODE_KINDS.FunctionApplication: {
        if (count === 1) return undefined;
        const applied = walkStored(store, store.operands[first], isInExcept);
        const args =
          count === 2
            ? walkStored(store, store.operands[first + 1], isInExcept)
            : walkStoredAll(store, first + 1, first + count, TUPLE_LEVELS, isInExcept);
        return applied && args && apply(APPLY_LEVELS, [applied, args], []);
      }
      case CODE_KINDS.FieldAccess: {
        const record = walkStored(store, store.operands[first], isInExcept);
        return record && apply(SELECT_LEVELS, [record, EMPTY_DATA], []);
      }
      default:
        return undefined;
    }
  };
  const walkBody = (definition: Definition, node: CodeNode | undefined) => {
    if (
      definition.kind !== "Operator" ||
      definition.isLocal ||
      CORE_SYMBOLS.has(definition.name) ||
      own.has(definition.name) ||
      context.imported.has(definition.name) ||
      definition.params.some((param) => param.arity !== 0 || param.name === definition.name)
    ) {
      return undefined;
    }
    locals.length = 0;
    bits.clear();
    names.length = 0;
    maxima.fill(TEMPORAL_LEVEL);
    constrained = 0;
    argConstraints = new Map();
    argParams = new Map();
    for (const param of definition.params) {
      const bit = getBit(param.name);
      if (bit === undefined) return undefined;
      const data = { params: 1 << bit, all: 1 << bit, nonLeibniz: 0, applied: NO_APPLIED };
      if (!bind(param.name, data)) return undefined;
    }
    return node === undefined || stored === undefined
      ? walk(definition.body, false)
      : walkStored(stored.store, stored.store.getOperand(node, definition.params.length), false);
  };
  const getDefinitionLevels = (
    definition: Definition,
    node: CodeNode | undefined,
  ): OperatorLevels | undefined => {
    if (definition.kind !== "Operator") return undefined;
    const body = walkBody(definition, node);
    if (body === undefined) return undefined;
    const formalBits = definition.params.map((param) => bits.get(param.name) ?? 0);
    const isFormal = (name: string) => definition.params.some((param) => param.name === name);
    const getParamNames = (set: number, isFormalSkipped = true) => {
      const found: string[] = [];
      for (let rest = set; rest !== 0; rest &= rest - 1) {
        const bit = 31 - Math.clz32(rest & -rest);
        if (!isFormalSkipped || !formalBits.includes(bit)) found.push(names[bit]);
      }
      return found;
    };
    const params = getParamNames(body.params);
    const constraints: [string, number][] = [];
    for (let rest = constrained; rest !== 0; rest &= rest - 1) {
      const bit = 31 - Math.clz32(rest & -rest);
      if (!formalBits.includes(bit)) constraints.push([names[bit], maxima[bit]]);
    }
    const nonLeibnizIndexes = formalBits.flatMap((bit, index) =>
      (body.nonLeibniz & (1 << bit)) !== 0 ? [index] : [],
    );
    const definitionLevels: OperatorLevels = {
      level: 0,
      isCorrect: true,
      requiredLeibnizArgs: NO_REQUIRED_LEIBNIZ_ARGS,
      params: new Set(params),
      constraints: new Map(constraints),
      argConstraints: new Map(
        [...argConstraints].filter((entry) => !isFormal(parseArgumentKey(entry[0]).operator)),
      ),
      argParams: new Map(
        [...argParams].filter((entry) => !isFormal(entry[1].operator) || !isFormal(entry[1].param)),
      ),
      allParams: toNames(getParamNames(body.all)),
      nonLeibnizParams: toNames(getParamNames(body.nonLeibniz)),
      appliedParams:
        body.applied === NO_APPLIED ? undefined : toNames(getParamNames(body.applied, false)),
      name: definition.name,
      formals: definition.params,
      maxLevels: formalBits.map((bit) => maxima[bit]),
      weights: formalBits.map((bit) => ((body.params & (1 << bit)) !== 0 ? 1 : 0)),
      minMaxLevels: definition.params.map(() => NO_LEVELS),
      conditions: NO_PARAMS,
      nonLeibniz: nonLeibnizIndexes.length === 0 ? NO_INDEXES : new Set(nonLeibnizIndexes),
    };
    return definitionLevels;
  };
  for (const definition of module.definitions) {
    const referenceCount = referenceKeys.length;
    const wasWide = isWide;
    isStoredKeyQualified = false;
    const node = stored?.unbuilt.get(definition);
    const definitionLevels =
      getDefinitionLevels(definition, node) ??
      (node === undefined ? undefined : getDefinitionLevels(definition, undefined));
    if (definitionLevels === undefined && !isPrefix) return undefined;
    if (definitionLevels === undefined) {
      referenceExpressions.length = referenceCount;
      referenceKeys.length = referenceCount;
      isWide = wasWide;
      break;
    }
    hasStoredQualifiedKey ||= isStoredKeyQualified;
    own.set(definition.name, definitionLevels);
    levels.push(definitionLevels);
  }
  const renameReferences = (start: number) => {
    let isQualified = false;
    for (let index = start; index < referenceKeys.length; index++) {
      const expression = referenceExpressions[index];
      const key = referenceKeys[index];
      if (expression.kind === "Identifier") expression.name = key;
      else expression.operator = key;
      isQualified ||= key.includes("!");
    }
    return isQualified;
  };
  const hasQualifiedKey = renameReferences(0) || hasStoredQualifiedKey;
  return {
    levels,
    isWide,
    hasQualifiedKey,
    resolution: keys === undefined ? undefined : { keys, texts: keyTexts },
  };
};
