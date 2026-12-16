import {
  isRecursiveConstruction,
  type Bound,
  type Definition,
  type Expression,
  type Module,
} from "./ast";
import { forEachChild } from "./instances";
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
import { isDeserializer, isWideString, shareNumbers } from "./dependencies";
import { CORE_SYMBOLS, DEFINITION_RESOLUTION, LOCAL_RESOLUTION, type Symbols } from "./resolve";
import { deferNames } from "./lazy-body";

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

const toNames = (names: string[]) => (names.length === 0 ? NO_PARAMS : new Set(names));

const MAX_PARAMS = 30;

const PLAIN_KINDS = new Set(["Definition", "Builtin", "Constant"]);

const hasFormal = (callee: OperatorLevels, name: string) => {
  for (let index = 0; index < callee.formals.length; index++) {
    if (callee.formals[index].name === name) return true;
  }
  return false;
};

interface PlainModule {
  levels: OperatorLevels[];
  isWide: boolean;
  hasQualifiedKey: boolean;
}

export interface PlainRecord {
  isPrefix: boolean;
  count: number;
  strings: string[];
  names: Int32Array;
  starts: Int32Array;
  levels: Int32Array;
  isWide: boolean;
  hasQualifiedKey: boolean;
}

export interface FastResolvedModule {
  isWide: boolean;
}

export const resolveAcceptedModule = (
  module: Module,
  imported: Symbols,
  getKey: (name: string) => string,
): FastResolvedModule | undefined => {
  if (
    module.instances.length > 0 ||
    module.assumptions.length > 0 ||
    module.theorems.length > 0 ||
    module.uses.length > 0 ||
    module.modules.length > 0
  ) {
    return undefined;
  }
  const own = new Set<string>();
  for (let index = 0; index < module.constants.length; index++) {
    const name = module.constants[index].name;
    if (imported.has(name)) return undefined;
    own.add(name);
  }
  for (let index = 0; index < module.variables.length; index++) {
    if (imported.has(module.variables[index].name)) return undefined;
  }
  for (let index = 0; index < module.units.length; index++) {
    const unit = module.units[index];
    if (unit.kind === "Recursive") {
      for (let declIndex = 0; declIndex < unit.declarations.length; declIndex++) {
        own.add(unit.declarations[declIndex].name);
      }
    }
  }
  for (let index = 0; index < module.definitions.length; index++) {
    const definition = module.definitions[index];
    if (definition.kind !== "Operator") return undefined;
    own.add(definition.name);
  }
  const localNames: string[] = [];
  const localKinds: number[] = [];
  const renameExpressions: (Expression & { kind: "Identifier" | "Apply" | "OperatorReference" })[] =
    [];
  const renameKeys: string[] = [];
  const localExpressions: (Expression & { kind: "Identifier" | "Apply" })[] = [];
  const localResolutions: number[] = [];
  let isWide = false;

  const pushPattern = (pattern: Bound["pattern"]) => {
    if (pattern.kind === "Name") {
      localNames.push(pattern.name);
      localKinds.push(0);
    } else {
      const patternNames = pattern.names;
      for (let index = 0; index < patternNames.length; index++) {
        localNames.push(patternNames[index]);
        localKinds.push(0);
      }
    }
  };

  const resolveName = (
    expression: Expression & { kind: "Identifier" | "Apply" | "OperatorReference" },
    name: string,
  ): boolean => {
    for (let index = localNames.length - 1; index >= 0; index--) {
      if (localNames[index] === name) {
        if (expression.kind !== "OperatorReference") {
          localExpressions.push(expression);
          localResolutions.push(localKinds[index]);
        }
        return true;
      }
    }
    if (name.includes("!")) return false;
    const key = own.has(name) ? getKey(name) : imported.get(name)?.key;
    if (key !== undefined && key !== name) {
      if (key.includes("!")) return false;
      renameExpressions.push(expression);
      renameKeys.push(key);
    }
    return true;
  };

  const walkList = (expressions: Expression[]): boolean => {
    for (let index = 0; index < expressions.length; index++) {
      if (!walk(expressions[index])) return false;
    }
    return true;
  };

  const walkBounds = (bounds: Bound[], body: Expression): boolean => {
    for (let index = 0; index < bounds.length; index++) {
      if (!walk(bounds[index].set)) return false;
    }
    const depth = localNames.length;
    for (let index = 0; index < bounds.length; index++) {
      pushPattern(bounds[index].pattern);
    }
    const isOk = walk(body);
    localNames.length = depth;
    localKinds.length = depth;
    return isOk;
  };

  const walk = (expression: Expression): boolean => {
    switch (expression.kind) {
      case "Number":
      case "Decimal":
      case "ExceptAt":
        return true;
      case "String":
        if (isWideString(expression.value)) isWide = true;
        return true;
      case "Identifier":
        return resolveName(expression, expression.name);
      case "Apply":
        if (isDeserializer(expression.operator)) isWide = true;
        if (!resolveName(expression, expression.operator)) return false;
        return walkList(expression.args);
      case "OperatorReference":
        return resolveName(expression, expression.operator);
      case "And":
      case "Or":
        return walkList(expression.operands);
      case "Prime":
      case "Unchanged":
      case "Enabled":
      case "Always":
      case "Eventually":
        return walk(expression.expression);
      case "If":
        return (
          walk(expression.condition) && walk(expression.consequent) && walk(expression.alternative)
        );
      case "Case": {
        const arms = expression.arms;
        for (let index = 0; index < arms.length; index++) {
          if (!walk(arms[index].condition) || !walk(arms[index].body)) return false;
        }
        return expression.other === undefined || walk(expression.other);
      }
      case "Let": {
        if (expression.recursive !== undefined || expression.instances !== undefined) return false;
        const depth = localNames.length;
        const innerDefs = expression.definitions;
        for (let index = 0; index < innerDefs.length; index++) {
          const inner = innerDefs[index];
          if (inner.kind !== "Operator" || inner.isRecursive) {
            localNames.length = depth;
            localKinds.length = depth;
            return false;
          }
          const innerDepth = localNames.length;
          for (let paramIndex = 0; paramIndex < inner.params.length; paramIndex++) {
            localNames.push(inner.params[paramIndex].name);
            localKinds.push(0);
          }
          const isInnerOk = walk(inner.body);
          localNames.length = innerDepth;
          localKinds.length = innerDepth;
          if (!isInnerOk) {
            localNames.length = depth;
            localKinds.length = depth;
            return false;
          }
          localNames.push(inner.name);
          localKinds.push(1);
        }
        const isBodyOk = walk(expression.body);
        localNames.length = depth;
        localKinds.length = depth;
        return isBodyOk;
      }
      case "Lambda": {
        const depth = localNames.length;
        for (let index = 0; index < expression.params.length; index++) {
          localNames.push(expression.params[index]);
          localKinds.push(0);
        }
        const isOk = walk(expression.body);
        localNames.length = depth;
        localKinds.length = depth;
        return isOk;
      }
      case "Forall":
      case "Exists":
        return walkBounds(expression.bounds, expression.body);
      case "UnboundedQuantifier": {
        const depth = localNames.length;
        for (let index = 0; index < expression.names.length; index++) {
          localNames.push(expression.names[index]);
          localKinds.push(0);
        }
        const isOk = walk(expression.body);
        localNames.length = depth;
        localKinds.length = depth;
        return isOk;
      }
      case "Choose": {
        if (expression.set !== undefined && !walk(expression.set)) return false;
        const depth = localNames.length;
        pushPattern(expression.pattern);
        const isOk = walk(expression.body);
        localNames.length = depth;
        localKinds.length = depth;
        return isOk;
      }
      case "SetEnumeration":
      case "Tuple":
        return walkList(expression.elements);
      case "SetFilter":
        return walkBounds([expression.bound], expression.predicate);
      case "SetMap":
        return walkBounds(expression.bounds, expression.expression);
      case "FunctionConstruction":
        if (isRecursiveConstruction(expression)) return false;
        return walkBounds(expression.bounds, expression.body);
      case "FunctionSet":
        return walk(expression.domain) && walk(expression.range);
      case "Record": {
        const fields = expression.fields;
        for (let index = 0; index < fields.length; index++) {
          if (!walk(fields[index].value)) return false;
        }
        return true;
      }
      case "Except": {
        if (!walk(expression.function)) return false;
        const updates = expression.updates;
        for (let index = 0; index < updates.length; index++) {
          const update = updates[index];
          const path = update.path;
          for (let stepIndex = 0; stepIndex < path.length; stepIndex++) {
            const step = path[stepIndex];
            if (step.kind === "Index" && !walkList(step.args)) return false;
          }
          if (!walk(update.value)) return false;
        }
        return true;
      }
      case "FunctionApplication":
        return walk(expression.function) && walkList(expression.args);
      case "Bracket":
        return walkList(expression.args);
      case "FieldAccess":
        return walk(expression.record);
      case "Product":
        return walkList(expression.factors);
      case "BoxAction":
      case "AngleAction":
        return walk(expression.action) && walk(expression.subscript);
      case "WeakFairness":
      case "StrongFairness":
        return (
          walk(expression.subscript) &&
          walk(expression.action) &&
          (expression.enabled === undefined || walk(expression.enabled))
        );
      default:
        return false;
    }
  };

  for (let index = 0; index < module.definitions.length; index++) {
    const definition = module.definitions[index];
    if (definition.kind !== "Operator") return undefined;
    localNames.length = 0;
    localKinds.length = 0;
    for (let paramIndex = 0; paramIndex < definition.params.length; paramIndex++) {
      localNames.push(definition.params[paramIndex].name);
      localKinds.push(0);
    }
    if (!walk(definition.body)) return undefined;
  }

  for (let index = 0; index < localExpressions.length; index++) {
    localExpressions[index].resolution =
      localResolutions[index] === 1 ? DEFINITION_RESOLUTION : LOCAL_RESOLUTION;
  }
  for (let index = 0; index < renameExpressions.length; index++) {
    const expression = renameExpressions[index];
    const key = renameKeys[index];
    if (expression.kind === "Identifier") expression.name = key;
    else expression.operator = key;
  }
  return { isWide };
};

export const checkPlainModule = (
  module: Module,
  context: PlainContext,
  isPrefix = false,
): PlainModule | undefined => {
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
    let allParams = all;
    let nonLeibnizParams = nonLeibniz;
    let applied = callee.appliedParams === undefined ? calleeParams : calleeApplied;
    let isApplied = callee.appliedParams !== undefined;
    for (let index = 0; index < operands.length; index++) {
      const operand = operands[index];
      if (getWeight(callee, index) === 1) params |= operand.params;
      constrain(operand.params, getMaxLevel(callee, index));
      allParams |= operand.all;
      nonLeibnizParams |= operand.nonLeibniz;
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
      allParams |= range.all;
      nonLeibnizParams |= range.nonLeibniz;
      applied |= range.applied === NO_APPLIED ? range.params : range.applied;
      if (range.applied !== NO_APPLIED) isApplied = true;
    }
    if (callee.argConstraints.size > 0 || callee.argParams.size > 0) {
      addArgumentLevels(callee, operands);
    }
    return params === 0 && allParams === 0 && nonLeibnizParams === 0 && !isApplied
      ? EMPTY_DATA
      : {
          params,
          all: allParams,
          nonLeibniz: nonLeibnizParams,
          applied: isApplied ? applied : NO_APPLIED,
        };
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
          exceptAt = parts.reduce(
            (union, part) => ({
              params: union.params | part.params,
              all: union.all | part.all,
              nonLeibniz: 0,
              applied: NO_APPLIED,
            }),
            EMPTY_DATA,
          );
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
  const getDefinitionLevels = (definition: Definition): OperatorLevels | undefined => {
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
    const body = walk(definition.body, false);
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
    const definitionLevels = getDefinitionLevels(definition);
    if (definitionLevels === undefined && !isPrefix) return undefined;
    if (definitionLevels === undefined) {
      referenceExpressions.length = referenceCount;
      referenceKeys.length = referenceCount;
      isWide = wasWide;
      break;
    }
    own.set(definition.name, definitionLevels);
    levels.push(definitionLevels);
  }
  let hasQualifiedKey = false;
  for (let index = 0; index < referenceKeys.length; index++) {
    const expression = referenceExpressions[index];
    const key = referenceKeys[index];
    if (expression.kind === "Identifier") expression.name = key;
    else expression.operator = key;
    hasQualifiedKey ||= key.includes("!");
  }
  return { levels, isWide, hasQualifiedKey };
};

const forEachDefinitionName = (
  definition: Definition,
  visit: (expression: Expression & { kind: "Identifier" | "Apply" }) => void,
) => {
  const stack: Expression[] = [definition.body];
  const push = (child: Expression) => {
    stack.push(child);
  };
  for (let expression = stack.pop(); expression !== undefined; expression = stack.pop()) {
    if (expression.kind === "Identifier" || expression.kind === "Apply") visit(expression);
    forEachChild(expression, push);
  }
};

export const recordPlainModule = (
  checked: Module,
  plain: PlainModule,
  isPrefix: boolean,
): PlainRecord => {
  const ids = new Map<string, number>();
  const strings: string[] = [];
  const getId = (text: string) => {
    const found = ids.get(text);
    if (found !== undefined) return found;
    ids.set(text, strings.length);
    strings.push(text);
    return strings.length - 1;
  };
  const names: number[] = [];
  const starts: number[] = [];
  for (const definition of checked.definitions.slice(0, plain.levels.length + 1)) {
    starts.push(names.length);
    forEachDefinitionName(definition, (expression) => {
      const name = expression.kind === "Identifier" ? expression.name : expression.operator;
      names.push(getId(name) * 2 + (expression.resolution === LOCAL_RESOLUTION ? 1 : 0));
    });
  }
  const levels: number[] = [];
  const pushNames = (items: ReadonlySet<string>) => {
    levels.push(items.size);
    for (const name of items) levels.push(getId(name));
  };
  const pushNumbers = (items: Iterable<number>, size: number) => {
    levels.push(size);
    for (const item of items) levels.push(item);
  };
  for (const definition of plain.levels) {
    pushNames(definition.params);
    levels.push(definition.constraints.size);
    for (const [name, level] of definition.constraints) levels.push(getId(name), level);
    levels.push(definition.argConstraints.size);
    for (const [key, level] of definition.argConstraints) levels.push(getId(key), level);
    levels.push(definition.argParams.size);
    for (const [key, argument] of definition.argParams) {
      levels.push(getId(key), getId(argument.operator), argument.index, getId(argument.param));
    }
    pushNames(definition.allParams);
    pushNames(definition.nonLeibnizParams);
    if (definition.appliedParams === undefined) levels.push(-1);
    else pushNames(definition.appliedParams);
    pushNumbers(definition.maxLevels, definition.maxLevels.length);
    pushNumbers(definition.weights, definition.weights.length);
    pushNumbers(definition.nonLeibniz, definition.nonLeibniz.size);
  }
  return {
    isPrefix,
    count: plain.levels.length,
    strings,
    names: shareNumbers(Int32Array, names),
    starts: shareNumbers(Int32Array, starts),
    levels: shareNumbers(Int32Array, levels),
    isWide: plain.isWide,
    hasQualifiedKey: plain.hasQualifiedKey,
  };
};

export const replayDefinitionNames = (
  definition: Definition,
  record: PlainRecord,
  start: number,
) => {
  const strings = record.strings;
  const names = record.names;
  let position = start;
  forEachDefinitionName(definition, (expression) => {
    const entry = names[position++];
    const name = strings[entry >> 1];
    if (expression.kind === "Identifier") expression.name = name;
    else expression.operator = name;
    if ((entry & 1) === 1) expression.resolution = LOCAL_RESOLUTION;
  });
};

export const replayPlainModule = (checked: Module, record: PlainRecord): PlainModule => {
  const strings = record.strings;
  const definitions = checked.definitions.slice(0, record.count);
  for (const [index, definition] of checked.definitions.slice(0, record.count + 1).entries()) {
    if (!deferNames(definition, record.starts[index])) {
      replayDefinitionNames(definition, record, record.starts[index]);
    }
  }
  const pool = record.levels;
  let offset = 0;
  const readNames = () => {
    const read: string[] = [];
    for (let count = pool[offset++]; count > 0; count--) read.push(strings[pool[offset++]]);
    return read;
  };
  const readNumbers = () => {
    const numbers: number[] = [];
    for (let count = pool[offset++]; count > 0; count--) numbers.push(pool[offset++]);
    return numbers;
  };
  const readLevels = (definition: Definition & { kind: "Operator" }): OperatorLevels => {
    const params = new Set(readNames());
    const constraints = new Map<string, number>();
    for (let count = pool[offset++]; count > 0; count--) {
      constraints.set(strings[pool[offset]], pool[offset + 1]);
      offset += 2;
    }
    const argConstraints = new Map<string, number>();
    for (let count = pool[offset++]; count > 0; count--) {
      argConstraints.set(strings[pool[offset]], pool[offset + 1]);
      offset += 2;
    }
    const argParams: ArgumentParams = new Map();
    for (let count = pool[offset++]; count > 0; count--) {
      argParams.set(strings[pool[offset]], {
        operator: strings[pool[offset + 1]],
        index: pool[offset + 2],
        param: strings[pool[offset + 3]],
      });
      offset += 4;
    }
    const allParams = toNames(readNames());
    const nonLeibnizParams = toNames(readNames());
    const isApplied = pool[offset] !== -1;
    if (!isApplied) offset++;
    const appliedParams = isApplied ? toNames(readNames()) : undefined;
    const maxLevels = readNumbers();
    const weights = readNumbers();
    const nonLeibniz = readNumbers();
    return {
      level: 0,
      isCorrect: true,
      requiredLeibnizArgs: NO_REQUIRED_LEIBNIZ_ARGS,
      params,
      constraints,
      argConstraints,
      argParams,
      allParams,
      nonLeibnizParams,
      appliedParams,
      name: definition.name,
      formals: definition.params,
      maxLevels,
      weights,
      minMaxLevels: definition.params.map(() => NO_LEVELS),
      conditions: NO_PARAMS,
      nonLeibniz: nonLeibniz.length === 0 ? NO_INDEXES : new Set(nonLeibniz),
    };
  };
  return {
    levels: definitions.flatMap((definition) =>
      definition.kind === "Operator" ? [readLevels(definition)] : [],
    ),
    isWide: record.isWide,
    hasQualifiedKey: record.hasQualifiedKey,
  };
};
